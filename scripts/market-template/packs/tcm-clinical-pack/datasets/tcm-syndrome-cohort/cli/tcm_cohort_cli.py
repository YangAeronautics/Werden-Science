#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tcm_cohort_cli.py — 中医临床辨证队列标准证候与四诊字段库控制 CLI
（纯 Python 3 标准库，无第三方依赖）。

子命令:
  search   检索 files/tcm_syndrome_dictionary.csv 中的证候/四诊字段与编码
  stats    按分组变量统计疗效/证候分布；任何 0 < n < 5 的单元格自动脱敏为 "<5"

设计原则（隐私与安全）:
  - 只读访问标准库 CSV，不修改任何输入文件；
  - 标准输出只打印脱敏 JSON 汇总，任何 0 < n < 5 的单元格一律输出字符串 "<5"；
  - 检测到未知变量、patient_id 重复膨胀、证据时间倒置时立即非 0 退出；
  - 所有示例与文档只使用包内相对路径或 <UserScienceRoot> 占位符。

退出码:
  0  成功
  2  参数错误（argparse 默认）
  3  UNKNOWN_VARIABLE           请求字段不在数据表头或字典中
  4  JOIN_ROW_INFLATION          同一 patient_id 出现重复行（一对多膨胀）
  5  TIME_REVERSAL_OR_PREVALENT_CASE  复查日期早于/等于基线辨证日期（时间倒置）
  6  FILE_NOT_FOUND / INVALID_CSV
"""

import argparse
import csv
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

CLI_DIR = Path(__file__).resolve().parent
DATASET_DIR = CLI_DIR.parent                     # datasets/tcm-syndrome-cohort
FILES_DIR = DATASET_DIR / "files"
DICTIONARY_CSV = FILES_DIR / "tcm_syndrome_dictionary.csv"

# 特殊缺失码（与有效 0 值严格区分）
MISSING_CODES = {"-1", "-2", "-8", "-9", "", "NA", "NaN", "nan", "null", "None", "."}
MISSING_LABELS = {
    "-1": "未采集",
    "-2": "拒答/拒填",
    "-8": "不适用（如未辨证）",
    "-9": "失访",
}

# 字典中用于“证候编码”检索的证候标准名称表（GB/T 16751.2 参考 + 脏腑/八纲/病性证素）
SYNDROME_CATALOG = [
    ("ZXGZ-001", "气虚证", "病性", "气短乏力、语声低微、舌淡、脉弱"),
    ("ZXGZ-002", "血虚证", "病性", "面色淡白、头晕心悸、舌淡、脉细"),
    ("ZXGZ-003", "阴虚证", "病性", "潮热盗汗、五心烦热、舌红少苔、脉细数"),
    ("ZXGZ-004", "阳虚证", "病性", "畏寒肢冷、舌淡胖、脉沉迟无力"),
    ("ZXGZ-005", "痰湿证", "病性", "胸闷痰多、苔白腻、脉滑"),
    ("ZXGZ-006", "湿热证", "病性", "身重困倦、苔黄腻、脉滑数"),
    ("ZXGZ-007", "血瘀证", "病性", "刺痛固定、舌紫暗或有瘀点、脉涩"),
    ("ZXGZ-008", "气滞证", "病性", "胀痛走窜、情志不畅、脉弦"),
    ("ZXGZ-009", "寒湿证", "病性", "形寒肢冷、苔白腻、脉濡缓"),
    ("ZXGZ-010", "风热证", "病性", "发热微恶风、咽痛、苔薄黄、脉浮数"),
    ("ZXGZ-011", "肝郁气滞证", "脏腑", "胁胀太息、情志抑郁、脉弦"),
    ("ZXGZ-012", "脾虚湿困证", "脏腑", "纳差便溏、苔白腻、脉濡"),
    ("ZXGZ-013", "心脾两虚证", "脏腑", "心悸失眠、食少乏力、舌淡、脉细弱"),
    ("ZXGZ-014", "肝肾阴虚证", "脏腑", "腰膝酸软、头晕耳鸣、舌红少苔"),
    ("ZXGZ-015", "脾肾阳虚证", "脏腑", "畏寒便溏、腰膝冷痛、舌淡胖"),
    ("ZXGZ-016", "肺脾气虚证", "脏腑", "咳喘气短、纳差、舌淡、脉弱"),
    ("ZXGZ-017", "胃热证", "脏腑", "胃脘灼痛、口臭、苔黄、脉数"),
    ("ZXGZ-018", "痰热扰心证", "脏腑", "心烦失眠、痰多、苔黄腻、脉滑数"),
]

# 四诊字段分组提示（检索用）
FOUR_DIAGNOSIS_GROUPS = {
    "inspection": "望诊（舌象/面色/形态）",
    "listening": "闻诊（声音/呼吸/气味）",
    "interrogation": "问诊（主诉/兼症/寒热汗出）",
    "palpation": "切诊（脉象/按诊）",
}


class CliError(Exception):
    def __init__(self, code, message, detail=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail or {}

    def emit(self):
        payload = {"error": self.code, "message": self.message, "detail": self.detail}
        sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stderr.flush()


def die(code, message, detail=None, exit_code=None):
    err = CliError(code, message, detail)
    err.exit_code = exit_code if exit_code is not None else {
        "UNKNOWN_VARIABLE": 3,
        "JOIN_ROW_INFLATION": 4,
        "TIME_REVERSAL_OR_PREVALENT_CASE": 5,
        "FILE_NOT_FOUND": 6,
        "INVALID_CSV": 6,
    }.get(code, 1)
    raise err


# ---------------------------------------------------------------------------
# 基础 IO
# ---------------------------------------------------------------------------
def load_dictionary():
    if not DICTIONARY_CSV.exists():
        die("FILE_NOT_FOUND", "字段字典不存在: {}".format(DICTIONARY_CSV))
    rows = []
    with DICTIONARY_CSV.open("r", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row.get("variable_name"):
                rows.append(row)
    if not rows:
        die("INVALID_CSV", "字段字典为空: {}".format(DICTIONARY_CSV))
    return rows


def read_table(path):
    p = Path(path)
    if not p.exists():
        die("FILE_NOT_FOUND", "输入表不存在: {}".format(path))
    try:
        with p.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            header = reader.fieldnames or []
            rows = list(reader)
    except UnicodeDecodeError:
        die("INVALID_CSV", "输入表不是 UTF-8 编码: {}".format(path))
    if not header:
        die("INVALID_CSV", "输入表缺少表头: {}".format(path))
    return header, rows


# ---------------------------------------------------------------------------
# search
# ---------------------------------------------------------------------------
def _query_tokens(q):
    """把查询词拆成 ASCII 词与中文单字/双字，避免整句中文只能精确匹配。"""
    toks = set()
    for ascii_tok in q.replace("_", " ").split():
        if ascii_tok.isascii():
            toks.add(ascii_tok)
        else:
            toks.add(ascii_tok)
            for ch in ascii_tok:
                toks.add(ch)
            for i in range(len(ascii_tok) - 1):
                toks.add(ascii_tok[i:i + 2])
    return {t for t in toks if t}


def _match_query(hay, q):
    if not q or q in hay:
        return True
    return any(tok in hay for tok in _query_tokens(q))


def cmd_search(args):
    rows = load_dictionary()
    q = (args.concept or args.field or "").strip().lower()
    hits = []
    for r in rows:
        hay = " ".join([
            r.get("variable_name", ""), r.get("display_name", ""),
            r.get("field_group", ""), r.get("concept", ""),
            r.get("description", ""), r.get("coding_scheme", ""),
        ]).lower()
        if _match_query(hay, q):
            hits.append({
                "variable_name": r.get("variable_name"),
                "display_name": r.get("display_name"),
                "field_group": r.get("field_group"),
                "concept": r.get("concept"),
                "description": r.get("description"),
                "value_type": r.get("value_type"),
                "coding_scheme": r.get("coding_scheme"),
                "recommended_roles": r.get("recommended_roles"),
                "special_missing_notes": r.get("special_missing_notes"),
            })
    syndrome_hits = []
    for code, name, system, hallmark in SYNDROME_CATALOG:
        hay = (code + " " + name + " " + system + " " + hallmark + " syndrome 证候 证").lower()
        if _match_query(hay, q):
            syndrome_hits.append({"code": code, "name": name, "system": system, "hallmark": hallmark})

    out = {
        "query": args.concept,
        "dictionary_file": "files/tcm_syndrome_dictionary.csv",
        "dictionary_rows": len(rows),
        "matched_fields": hits,
        "matched_syndromes": syndrome_hits,
        "four_diagnosis_groups": FOUR_DIAGNOSIS_GROUPS,
        "missing_codes": MISSING_LABELS,
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))
    if not hits and not syndrome_hits:
        die("UNKNOWN_VARIABLE", "未在字典或证候编码表中检索到: {}".format(args.concept), {"query": args.concept}, exit_code=3)
    return 0


# ---------------------------------------------------------------------------
# stats
# ---------------------------------------------------------------------------
def _is_missing(v):
    return v is None or str(v).strip() in MISSING_CODES


def _mask_count(n):
    """0 < n < 5 脱敏为 '<5'；0 保持 0（代表该组确实无记录，不泄漏个体）。"""
    if n is None:
        return None
    if 0 < n < 5:
        return "<5"
    return n


def _mask_pct(pct, n):
    if n is None or (0 < n < 5):
        return "<5"
    return round(pct, 2)


def cmd_stats(args):
    dict_rows = load_dictionary()
    dict_vars = {r["variable_name"] for r in dict_rows}
    header, rows = read_table(args.input)

    # 1) 未知字段阻断
    requested = [c for c in [args.group_by, args.outcome] if c]
    for c in requested:
        if c not in header:
            die("UNKNOWN_VARIABLE", "请求字段不在输入表表头: {}".format(c), {"column": c, "header": header})
        if dict_vars and c not in dict_vars:
            die("UNKNOWN_VARIABLE", "请求字段不在标准字段字典中: {}".format(c), {"column": c})

    # 2) patient_id 重复膨胀阻断（仅当输入含 patient_id 列时检查）
    if "patient_id" in header:
        ids = [r.get("patient_id") for r in rows if not _is_missing(r.get("patient_id"))]
        dup = [k for k, v in Counter(ids).items() if v > 1]
        if dup:
            die("JOIN_ROW_INFLATION",
                "patient_id 出现重复行（疑似连接膨胀）: {} 个重复 ID".format(len(dup)),
                {"duplicates_sample": dup[:10], "duplicate_count": len(dup)})

    # 3) 时间倒置阻断（仅有 visit_date 与 baseline_date/review_date 时检查）
    if "baseline_date" in header and "review_date" in header:
        bad = []
        for r in rows:
            b, rv = r.get("baseline_date"), r.get("review_date")
            if _is_missing(b) or _is_missing(rv):
                continue
            if str(rv).strip() <= str(b).strip():
                bad.append({"patient_id": r.get("patient_id"), "baseline_date": b, "review_date": rv})
        if bad:
            die("TIME_REVERSAL_OR_PREVALENT_CASE",
                "复查日期不晚于基线日期（时间倒置）: {} 条".format(len(bad)),
                {"sample": bad[:5]})

    total = len(rows)
    out = {
        "input_file": str(args.input),
        "total_rows": total,
        "group_by": args.group_by,
        "outcome": args.outcome,
        "privacy": {"rule": "0 < n < 5 => '<5'", "applied": True},
    }

    if args.group_by:
        gvals = [r.get(args.group_by) for r in rows]
        groups = defaultdict(list)
        for r in rows:
            g = r.get(args.group_by)
            g = "MISSING" if _is_missing(g) else str(g).strip()
            groups[g].append(r)

        table = {}
        for g, grows in sorted(groups.items()):
            n_group = len(grows)
            entry = {"n": _mask_count(n_group)}
            if args.outcome:
                counts = Counter()
                for r in grows:
                    ov = r.get(args.outcome)
                    ov = "MISSING" if _is_missing(ov) else str(ov).strip()
                    counts[ov] += 1
                dist = {}
                for k, v in sorted(counts.items()):
                    dist[k] = {
                        "n": _mask_count(v),
                        "pct": _mask_pct(100.0 * v / n_group, v) if n_group else None,
                    }
                entry["outcome_distribution"] = dist
            table[g] = entry
        out["groups"] = table
        out["group_n"] = _mask_count(len(groups)) if len(groups) < 5 else len(groups)
    else:
        if args.outcome:
            counts = Counter()
            for r in rows:
                ov = r.get(args.outcome)
                ov = "MISSING" if _is_missing(ov) else str(ov).strip()
                counts[ov] += 1
            dist = {}
            for k, v in sorted(counts.items()):
                dist[k] = {"n": _mask_count(v), "pct": _mask_pct(100.0 * v / total, v) if total else None}
            out["outcome_distribution"] = dist

    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="tcm_cohort_cli.py",
        description="中医临床辨证队列标准证候/四诊字段检索与 <5 脱敏统计 CLI（纯 Python 3 标准库）",
    )
    sub = parser.add_subparsers(dest="command")

    p_search = sub.add_parser("search", help="检索证候与四诊字段字典（JSON 输出）")
    p_search.add_argument("--concept", required=True, help="检索词，如 syndrome / 舌 / 脉 / 阳证 / 气虚")

    p_stats = sub.add_parser("stats", help="分组统计（0<n<5 自动脱敏为 '<5'）")
    p_stats.add_argument("--input", required=True, help="本地只读 CSV 输入表路径")
    p_stats.add_argument("--group-by", default=None, help="分组变量（须在表头与字典中）")
    p_stats.add_argument("--outcome", default=None, help="结局变量（须在表头与字典中）")

    args = parser.parse_args(argv)
    if args.command == "search":
        try:
            return cmd_search(args)
        except CliError as e:
            e.emit()
            return getattr(e, "exit_code", 1)
    if args.command == "stats":
        try:
            return cmd_stats(args)
        except CliError as e:
            e.emit()
            return getattr(e, "exit_code", 1)
    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
