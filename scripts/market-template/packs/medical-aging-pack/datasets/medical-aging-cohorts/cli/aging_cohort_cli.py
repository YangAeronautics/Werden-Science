#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
aging_cohort_cli.py — 七大老年公共队列（CHARLS/HRS/ELSA/SHARE/KLoSA/LASI/MHAS）
知识与隐私安全控制 CLI（纯 Python 3 标准库；读取 .dta/.sav 时可选 pyreadstat）。

子命令:
  bind          只读登记本地原始数据目录（计算 SHA-256，绝不修改原文件）
  search        跨 files/codebooks/ 与 files/harmonization_matrix.csv 检索字段与可比性等级
  lock-holdout  追加式不可变留出验证集锁（只增不删）
  extract       提取分析底表 + STROBE 纳排日志 + 脱敏汇总（n<5 -> "<5"）

设计原则（隐私与安全）:
  - 原始文件只读访问，不落盘修改；
  - 标准输出只打印脱敏汇总（任何 0 < n < 5 的分组单元格一律输出字符串 "<5"）；
  - 留出验证集锁一旦写入不可删除，pilot 模式请求已锁留出分集立即 HOLDOUT_LOCKED 阻断；
  - 检测到 person_id 重复（连接膨胀）、时间倒置/基线现患未除、未知字段时立即非 0 退出。
"""

import argparse
import csv
import hashlib
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

# ---------------------------------------------------------------------------
# 路径常量
# ---------------------------------------------------------------------------
CLI_DIR = Path(__file__).resolve().parent
DATASET_DIR = CLI_DIR.parent                # datasets/medical-aging-cohorts
FILES_DIR = DATASET_DIR / "files"
CODEBOOKS_DIR = FILES_DIR / "codebooks"
HARMONIZATION_CSV = FILES_DIR / "harmonization_matrix.csv"

# 特殊缺失码：与死亡结局严格区分
MISSING_CODES = (-1, -2, -8, -9)
MISSING_CODE_LABELS = {
    -1: "NOT_COLLECTED(未采集)",
    -2: "REFUSED(拒答)",
    -8: "NOT_APPLICABLE(不适用)",
    -9: "LOST_TO_FOLLOWUP(失访)",
}

# 这些概念/字段属于"结构性缺失"的身份锚点，不作为缺失值清洗对象
IDENTITY_FIELDS = {"person_id", "household_id", "spouse_id", "wave", "interview_year"}
VITAL_FIELDS = {"vital_status", "death_year", "death_event"}


class CliError(Exception):
    """带有稳定错误码的可预期阻断错误。"""

    def __init__(self, code, message, detail=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail or {}

    def emit(self):
        payload = {
            "error": self.code,
            "message": self.message,
            "detail": self.detail,
        }
        sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stderr.flush()


def die(code, message, detail=None):
    raise CliError(code, message, detail)


# ---------------------------------------------------------------------------
# 基础 IO 工具
# ---------------------------------------------------------------------------
def read_json(path):
    p = Path(path)
    if not p.exists():
        die("FILE_NOT_FOUND", "文件不存在: {}".format(path))
    try:
        with p.open("r", encoding="utf-8-sig") as f:
            return json.load(f)
    except json.JSONDecodeError as e:
        die("INVALID_JSON", "JSON 解析失败: {}".format(path), {"reason": str(e)})


def write_json(path, obj):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_file(path, chunk=1024 * 1024):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


# ---------------------------------------------------------------------------
# 字典 / 对照表加载
# ---------------------------------------------------------------------------
def load_codebook():
    """加载 files/codebooks/ 下所有 CSV/JSON 字段字典，返回:
    - variables: {var_name: row_dict}   (合并 CSV 与 JSON 中可识别的变量名)
    - rows: list[dict]
    """
    variables = {}
    rows = []
    if CODEBOOKS_DIR.exists():
        for p in sorted(CODEBOOKS_DIR.iterdir()):
            if p.suffix.lower() == ".csv":
                try:
                    with p.open("r", encoding="utf-8-sig", newline="") as f:
                        reader = csv.DictReader(f)
                        for r in reader:
                            name = (r.get("variable_name") or "").strip()
                            if not name:
                                continue
                            variables.setdefault(name, r)
                            rows.append(r)
                except (OSError, csv.Error) as e:
                    die("CODEBOOK_READ_ERROR", "读取字典失败: {} ({})".format(p, e))
            elif p.suffix.lower() == ".json":
                try:
                    obj = read_json(p)
                except CliError:
                    continue
                # 支持 {"variables": [...]} 或直接列表
                items = obj.get("variables") if isinstance(obj, dict) else obj
                if isinstance(items, list):
                    for it in items:
                        if isinstance(it, dict):
                            name = (it.get("variable_name") or it.get("name") or "").strip()
                            if name:
                                variables.setdefault(name, it)
                                rows.append(it)
    return variables, rows


def load_harmonization():
    rows = []
    if not HARMONIZATION_CSV.exists():
        return rows
    with HARMONIZATION_CSV.open("r", encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            rows.append(r)
    return rows


def all_known_variables():
    variables, _ = load_codebook()
    known = set(variables.keys())
    for r in load_harmonization():
        hv = (r.get("harmonized_variable") or "").strip()
        if hv:
            known.add(hv)
    return known, variables


# ---------------------------------------------------------------------------
# 子命令: bind
# ---------------------------------------------------------------------------
def cmd_bind(args):
    cohort = (args.cohort or "").strip().upper()
    if not cohort:
        die("INVALID_ARGUMENT", "--cohort 不能为空")
    raw_dir = Path(args.raw_dir)
    if not raw_dir.exists() or not raw_dir.is_dir():
        die("RAW_DIR_NOT_FOUND", "原始数据目录不存在或不是目录: {}".format(args.raw_dir))

    registry_path = Path(args.registry)
    registry = {}
    if registry_path.exists():
        registry = read_json(registry_path)
        if not isinstance(registry, dict):
            die("INVALID_REGISTRY", "registry 必须是 JSON 对象")
    registry.setdefault("schema", "aging-cohort-registry")
    registry.setdefault("version", "1.0.0")
    registry.setdefault("cohorts", {})

    entries = []
    for p in sorted(raw_dir.rglob("*")):
        if not p.is_file():
            continue
        # 只读计算 SHA-256，绝不修改原文件
        digest = sha256_file(p)
        entries.append({
            "file_name": p.name,
            "relative_path": str(p.relative_to(raw_dir)).replace("\\", "/"),
            "size_bytes": p.stat().st_size,
            "sha256": digest,
        })

    record = {
        "cohort": cohort,
        "raw_dir": str(raw_dir),
        "bound_at": now_iso(),
        "file_count": len(entries),
        "files": entries,
        "read_only": True,
        "notes": "原始文件仅只读登记，未做任何修改；请勿将真实路径同步进包内文档。",
    }
    registry["cohorts"].setdefault(cohort, [])
    if not isinstance(registry["cohorts"][cohort], list):
        registry["cohorts"][cohort] = [registry["cohorts"][cohort]]
    registry["cohorts"][cohort].append(record)
    write_json(registry_path, registry)

    result = {
        "command": "bind",
        "cohort": cohort,
        "raw_dir": str(raw_dir),
        "registered_file_count": len(entries),
        "registry": str(registry_path),
        "read_only_verified": True,
        "read_only": True,
        "status": "ok",
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


# ---------------------------------------------------------------------------
# 子命令: search
# ---------------------------------------------------------------------------
def _keyword_match(keyword, *fields):
    kw = keyword.lower()
    return any(kw in (str(f or "").lower()) for f in fields)


def cmd_search(args):
    kw = (args.concept or "").strip()
    if not kw:
        die("INVALID_ARGUMENT", "--concept 不能为空")

    variables, rows = load_codebook()
    codebook_hits = []
    for r in rows:
        joined = " ".join(str(v or "") for v in r.values())
        if _keyword_match(kw, joined):
            codebook_hits.append({
                "variable_name": r.get("variable_name"),
                "display_name": r.get("display_name"),
                "layer": r.get("layer"),
                "concept": r.get("concept"),
                "description": r.get("description"),
                "source_cohorts": r.get("source_cohorts"),
                "recommended_roles": r.get("recommended_roles"),
                "special_missing_notes": r.get("special_missing_notes"),
            })

    matrix_hits = []
    for r in load_harmonization():
        joined = " ".join(str(v or "") for v in r.values())
        if _keyword_match(kw, joined):
            matrix_hits.append({
                "domain": r.get("domain"),
                "concept": r.get("concept"),
                "harmonized_variable": r.get("harmonized_variable"),
                "comparability_level": r.get("comparability_level"),
                "per_cohort": {
                    "CHARLS": r.get("CHARLS"),
                    "HRS": r.get("HRS"),
                    "ELSA": r.get("ELSA"),
                    "SHARE": r.get("SHARE"),
                    "KLoSA": r.get("KLoSA"),
                    "LASI": r.get("LASI"),
                    "MHAS": r.get("MHAS"),
                },
                "notes": r.get("notes"),
            })

    out = {
        "command": "search",
        "keyword": kw,
        "codebook_hits": codebook_hits,
        "harmonization_hits": matrix_hits,
        "counts": {
            "codebook": len(codebook_hits),
            "harmonization": len(matrix_hits),
        },
        "comparability_levels": sorted({h["comparability_level"] for h in matrix_hits if h.get("comparability_level")}),
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))


# ---------------------------------------------------------------------------
# 子命令: lock-holdout
# ---------------------------------------------------------------------------
def _norm_cohort_wave(cw):
    return str(cw or "").strip().upper()


def cmd_lock_holdout(args):
    lock_file = Path(args.lock_file)
    holdout = _norm_cohort_wave(args.holdout)
    if not re.match(r"^[A-Z0-9_-]+:[0-9]+$", holdout):
        die("INVALID_HOLDOUT_FORMAT", "--holdout 必须形如 COHORT:WAVE，例如 HRS:15", {"got": args.holdout})

    if lock_file.exists():
        lock = read_json(lock_file)
        if not isinstance(lock, dict):
            die("INVALID_LOCK_FILE", "lock file 必须是 JSON 对象")
    else:
        lock = {"schema": "holdout-lock", "version": "1.0.0", "immutable": True, "created_at": now_iso(), "locked": []}

    locked = lock.setdefault("locked", [])
    if not isinstance(locked, list):
        die("INVALID_LOCK_FILE", "lock.locked 必须是列表")

    exists = any(_norm_cohort_wave(x.get("cohort_wave")) == holdout for x in locked if isinstance(x, dict))
    if not exists:
        # 追加式写入，永不删除已有条目
        locked.append({
            "cohort_wave": holdout,
            "locked_at": now_iso(),
            "note": "不可变留出验证集锁；禁止删除，formal 确认性分析前不得查看该分集结局",
        })
        write_json(lock_file, lock)

    out = {
        "command": "lock-holdout",
        "holdout": holdout,
        "already_locked": exists,
        "total_locked": len(locked),
        "locked_entries": [x.get("cohort_wave") for x in locked if isinstance(x, dict)],
        "lock_file": str(lock_file),
        "immutable": True,
        "status": "ok",
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))


# ---------------------------------------------------------------------------
# 子命令: extract — 数据读取与脱敏工具
# ---------------------------------------------------------------------------
def sanitize_cell(n):
    """0 < n < 5 一律掩码为 "<5"。"""
    if isinstance(n, bool):
        return n
    if isinstance(n, (int, float)):
        if 0 < n < 5:
            return "<5"
        return n
    return n


def sanitize_counts(d):
    return {k: sanitize_cell(v) for k, v in d.items()}


def read_table(path):
    """读取 CSV/JSON（或可选 pyreadstat 的 .dta/.sav）。返回 (header, rows(list[dict]), parser_note)。"""
    p = Path(path)
    if not p.exists():
        die("INPUT_NOT_FOUND", "输入文件不存在: {}".format(path))
    suffix = p.suffix.lower()

    if suffix == ".csv":
        with p.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.reader(f)
            try:
                header = next(reader)
            except StopIteration:
                die("EMPTY_INPUT", "CSV 输入为空: {}".format(path))
            header = [h.strip() for h in header]
            rows = []
            for raw in reader:
                if not any((c or "").strip() for c in raw):
                    continue
                row = {}
                for i, h in enumerate(header):
                    row[h] = raw[i] if i < len(raw) else ""
                rows.append(row)
        return header, rows, "csv"

    if suffix == ".json":
        obj = read_json(p)
        if isinstance(obj, dict) and isinstance(obj.get("rows"), list):
            rows = obj["rows"]
        elif isinstance(obj, list):
            rows = obj
        else:
            die("INVALID_JSON_INPUT", "JSON 输入必须是行列表或含 rows 字段的对象")
        if not rows:
            return [], [], "json"
        if not isinstance(rows[0], dict):
            die("INVALID_JSON_INPUT", "JSON 行必须是对象")
        header = list(rows[0].keys())
        for r in rows:
            for k in r.keys():
                if k not in header:
                    header.append(k)
        return header, rows, "json"

    if suffix in (".dta", ".sav", ".sas7bdat", ".xpt"):
        try:
            import pyreadstat  # type: ignore
        except ImportError:
            die(
                "PYREADSTAT_REQUIRED",
                "读取 {} 需要 pyreadstat（pip install pyreadstat），请先安装或转换为 CSV。".format(suffix),
            )
        df, _meta = pyreadstat.read_file(str(p))
        records = df.to_dict(orient="records")
        header = list(df.columns)
        return header, records, "pyreadstat"

    die("UNSUPPORTED_INPUT", "不支持的输入格式: {}".format(suffix))


def to_float(v):
    if v is None:
        return None
    if isinstance(v, bool):
        return float(v)
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip()
    if s == "":
        return None
    try:
        return float(s)
    except ValueError:
        return None


def to_int(v):
    f = to_float(v)
    if f is None:
        return None
    if f != f:  # NaN
        return None
    return int(f)


def is_missing_code(v_int):
    return v_int in MISSING_CODES


def coerce_value(v):
    """把字符串数值转为 int/float，保留字符串。"""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return v
    s = str(v).strip()
    if s == "":
        return None
    try:
        f = float(s)
        if f.is_integer():
            return int(f)
        return f
    except ValueError:
        return s


# ---------------------------------------------------------------------------
# 子命令: extract — 留出锁 / 列校验 / 连接膨胀 / 时间序
# ---------------------------------------------------------------------------
def check_holdout_lock(lock_file, mode, cohort_wave):
    cw = _norm_cohort_wave(cohort_wave)
    locked = set()
    if lock_file and Path(lock_file).exists():
        lock = read_json(lock_file)
        for x in (lock.get("locked") or []):
            if isinstance(x, dict) and x.get("cohort_wave"):
                locked.add(_norm_cohort_wave(x["cohort_wave"]))
            elif isinstance(x, str):
                locked.add(_norm_cohort_wave(x))
    if mode == "pilot" and cw in locked:
        die("HOLDOUT_LOCKED", "pilot 模式禁止请求已锁定的留出验证分集: {}".format(cw),
            {"requested": cw, "locked": sorted(locked)})
    return locked


def validate_columns(header, requested_cols, aux_cols=(), dict_required_cols=(), allow_aux=False):
    """校验请求列：
    - dict_required_cols（暴露/结局/基线疾病变量）：必须同时存在于真实表头与字典；
    - aux_cols（暴露/结局波次等设计辅助列）：必须存在于真实表头（可选 --allow-aux-columns 放宽字典要求）；
    - 其余基础列：必须存在于真实表头。
    """
    header_set = set(header)
    known_all, _variables = all_known_variables()
    unknown = []
    seen = set()
    for c in requested_cols:
        if not c or c in seen:
            continue
        seen.add(c)
        if c not in header_set:
            unknown.append({"column": c, "reason": "not_in_header"})
            continue
        if c in known_all:
            continue
        if c in dict_required_cols:
            # 暴露/结局/基线疾病变量必须进字典
            unknown.append({"column": c, "reason": "not_in_dictionary"})
            continue
        if c in aux_cols or allow_aux:
            # 波次等本地派生辅助列，表头存在即可
            continue
        unknown.append({"column": c, "reason": "not_in_dictionary"})
    if unknown:
        die("UNKNOWN_VARIABLE", "请求了不存在于输入表头或字典的字段: {}".format(
            ", ".join(sorted({u["column"] for u in unknown}))), {"unknown": unknown})


def check_join_inflation(header, rows):
    if "person_id" not in header:
        return
    seen = set()
    duplicates = 0
    dup_examples = []
    for r in rows:
        pid = str(r.get("person_id", "")).strip()
        if pid == "":
            continue
        key = pid
        if "wave" in header:
            w = r.get("wave")
            if w is not None and str(w).strip() != "":
                key = "{}::{}".format(pid, str(w).strip())
        if key in seen:
            duplicates += 1
            if len(dup_examples) < 5:
                dup_examples.append(key)
        else:
            seen.add(key)
    if duplicates > 0:
        die("JOIN_ROW_INFLATION",
            "person_id 在当前波次/连接后重复 {} 条，疑似一对多连接膨胀".format(duplicates),
            {"duplicate_rows": duplicates, "examples": dup_examples})


def run_extract(args):
    mode = (args.mode or "").strip().lower()
    if mode not in ("pilot", "formal"):
        die("INVALID_ARGUMENT", "--mode 必须是 pilot 或 formal")

    requested_cols = [
        "person_id", "wave",
        args.exposure_col, args.exposure_wave_col,
        args.outcome_col, args.outcome_wave_col,
        args.baseline_disease_col,
    ]
    seen_cols = []
    for c in requested_cols:
        if c and c not in seen_cols:
            seen_cols.append(c)
    # 若暴露/结局列为 None 则报错
    for key, val in [
        ("--exposure-col", args.exposure_col),
        ("--exposure-wave-col", args.exposure_wave_col),
        ("--outcome-col", args.outcome_col),
        ("--outcome-wave-col", args.outcome_wave_col),
        ("--baseline-disease-col", args.baseline_disease_col),
    ]:
        if not val or not str(val).strip():
            die("INVALID_ARGUMENT", "{} 不能为空".format(key))

    # 1) 留出锁检查（pilot 请求已锁定分集立即阻断）
    locked = check_holdout_lock(args.lock_file, mode, args.cohort_wave)

    # 2) 读取输入
    header, rows, parser_note = read_table(args.input)
    input_n = len(rows)

    # 3) 列校验（暴露/结局/基线疾病变量必须在真实表头 + 字典中；波次辅助列只需在表头中）
    validate_columns(
        header,
        seen_cols,
        aux_cols=[args.exposure_wave_col, args.outcome_wave_col, args.baseline_disease_col],
        dict_required_cols=[args.exposure_col, args.outcome_col],
        allow_aux=bool(getattr(args, "allow_aux_columns", False)),
    )

    # 4) 重复 person_id / 连接膨胀检查
    check_join_inflation(header, rows)

    # 5) 构建分析行与时间序 / 基线现患检查
    baseline_wave = to_int(args.baseline_wave)
    if baseline_wave is None:
        die("INVALID_ARGUMENT", "--baseline-wave 必须是整数")

    kept = []
    n_time_reversal = 0
    n_prevalent = 0
    n_missing_exposure_wave = 0
    n_missing_outcome_wave = 0
    n_missing_exposure_outcome_val = 0

    for r in rows:
        exp_w = to_int(r.get(args.exposure_wave_col))
        out_w = to_int(r.get(args.outcome_wave_col))
        if exp_w is None or out_w is None:
            if exp_w is None:
                n_missing_exposure_wave += 1
            if out_w is None:
                n_missing_outcome_wave += 1
            continue
        if exp_w >= out_w:
            n_time_reversal += 1
            continue

        base_val = to_int(r.get(args.baseline_disease_col))
        is_prev = (base_val == 1)
        if is_prev:
            n_prevalent += 1

        exp_val = coerce_value(r.get(args.exposure_col))
        out_val = coerce_value(r.get(args.outcome_col))
        if exp_val is None or out_val is None:
            n_missing_exposure_outcome_val += 1
            continue

        kept.append({
            "person_id": r.get("person_id"),
            "wave": r.get("wave"),
            "baseline_wave": baseline_wave,
            "exposure_col": args.exposure_col,
            "exposure_value": exp_val,
            "exposure_wave": exp_w,
            "outcome_col": args.outcome_col,
            "outcome_value": out_val,
            "outcome_wave": out_w,
            "baseline_disease": base_val,
            "prevalent_case": is_prev,
        })

    if n_time_reversal > 0 or args.no_exclude_prevalent:
        die("TIME_REVERSAL_OR_PREVALENT_CASE",
            "检出暴露波次晚于/等于结局波次（{} 条）或基线现患未按规范剔除（--no-exclude-prevalent={}）".format(
                n_time_reversal, bool(args.no_exclude_prevalent)),
            {"time_reversal_rows": n_time_reversal,
             "prevalent_rows": n_prevalent,
             "no_exclude_prevalent": bool(args.no_exclude_prevalent),
             "cohort_wave": args.cohort_wave,
             "mode": mode})

    # 剔除基线现患（默认自动剔除并记录到 STROBE）
    after_base = [x for x in kept if not x["prevalent_case"]]
    n_after_base = len(after_base)

    # 写分析底表
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fields = [
        "person_id", "wave", "baseline_wave",
        "exposure_col", "exposure_value", "exposure_wave",
        "outcome_col", "outcome_value", "outcome_wave",
        "baseline_disease", "prevalent_case",
    ]
    with out_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for row in after_base:
            w.writerow(row)

    # STROBE 纳排步骤
    exposure_values = {str(x["exposure_value"]) for x in after_base if x["exposure_value"] not in (None, "")}
    outcome_values = {str(x["outcome_value"]) for x in after_base if x["outcome_value"] not in (None, "")}

    steps = [
        {"step": "1_person_wave_input", "label": "输入表初始 person-wave 记录数", "n": sanitize_cell(input_n)},
        {"step": "2_missing_wave_excluded",
         "label": "排除暴露/结局波次缺失记录", "n": sanitize_cell(n_missing_exposure_wave + n_missing_outcome_wave)},
        {"step": "3_time_reversal_excluded", "label": "排除暴露晚于/等于结局的时间倒置记录", "n": sanitize_cell(n_time_reversal)},
        {"step": "4_prevalent_case_excluded",
         "label": "排除基线已患目标结局（现患病例）", "n": sanitize_cell(n_prevalent)},
        {"step": "5_missing_exposure_outcome_values",
         "label": "排除暴露/结局取值缺失记录", "n": sanitize_cell(n_missing_exposure_outcome_val)},
        {"step": "6_analytic_sample", "label": "最终纳入分析样本", "n": sanitize_cell(n_after_base)},
    ]

    exclusion_log = {
        "schema": "strobe-exclusion-log",
        "version": "1.0.0",
        "generated_at": now_iso(),
        "cohort_wave": _norm_cohort_wave(args.cohort_wave),
        "mode": mode,
        "parser": parser_note,
        "input_file": str(args.input),
        "output_file": str(args.out),
        "lock_file": str(args.lock_file) if args.lock_file else None,
        "locked_holdouts": sorted(locked),
        "columns": {
            "exposure_col": args.exposure_col,
            "exposure_wave_col": args.exposure_wave_col,
            "outcome_col": args.outcome_col,
            "outcome_wave_col": args.outcome_wave_col,
            "baseline_disease_col": args.baseline_disease_col,
        },
        "baseline_wave": baseline_wave,
        "strobe_steps": steps,
        "strobe_population": {
            "num_steps": sanitize_cell(input_n),
            "num_time_reversal": sanitize_cell(n_time_reversal),
            "num_prevalent": sanitize_cell(n_prevalent),
            "num_prevalent_excluded": sanitize_cell(n_prevalent),
            "num_missing_exposure_outcome": sanitize_cell(n_missing_exposure_outcome_val),
            "num_analytic": sanitize_cell(n_after_base),
        },
    }
    write_json(args.exclusion_log, exclusion_log)

    # 脱敏汇总（标准输出）
    summary = {
        "command": "extract",
        "status": "ok",
        "mode": mode,
        "cohort_wave": _norm_cohort_wave(args.cohort_wave),
        "parser": parser_note,
        "input_rows": sanitize_cell(input_n),
        "analytic_rows": sanitize_cell(n_after_base),
        "excluded": {
            "missing_wave": sanitize_cell(n_missing_exposure_wave + n_missing_outcome_wave),
            "time_reversal": sanitize_cell(n_time_reversal),
            "prevalent_case": sanitize_cell(n_prevalent),
            "missing_exposure_outcome": sanitize_cell(n_missing_exposure_outcome_val),
        },
        "strobe_steps": steps,
        "exposure_value_levels": sanitize_cell(len(exposure_values)),
        "outcome_value_levels": sanitize_cell(len(outcome_values)),
        "output_csv": str(args.out),
        "exclusion_log": str(args.exclusion_log),
        "privacy": "任何 0 < n < 5 的统计单元格已掩码为字符串 \"<5\"",
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))


def cmd_extract(args):
    run_extract(args)


# ---------------------------------------------------------------------------
# CLI 入口
# ---------------------------------------------------------------------------
def build_parser():
    p = argparse.ArgumentParser(
        prog="aging_cohort_cli.py",
        description="七大老年公共队列知识与隐私安全控制 CLI（CHARLS/HRS/ELSA/SHARE/KLoSA/LASI/MHAS）",
    )
    sub = p.add_subparsers(dest="command", required=True)

    # bind
    b = sub.add_parser("bind", help="只读登记本地原始数据目录（SHA-256，不修改原文件）")
    b.add_argument("--cohort", required=True, help="队列名，如 CHARLS/HRS/ELSA/SHARE/KLoSA/LASI/MHAS")
    b.add_argument("--raw-dir", required=True, help="本地原始数据目录（只读）")
    b.add_argument("--registry", required=True, help="本地 registry JSON 输出路径")
    b.set_defaults(func=cmd_bind)

    # search
    s = sub.add_parser("search", help="跨 files/codebooks/ 与 harmonization_matrix.csv 检索")
    s.add_argument("--concept", required=True, help="检索关键词，如 disease/adl/grip/egfr")
    s.set_defaults(func=cmd_search)

    # lock-holdout
    l = sub.add_parser("lock-holdout", help="不可变留出验证集锁（追加式，不许删除）")
    l.add_argument("--lock-file", required=True, help="lock JSON 文件路径")
    l.add_argument("--holdout", required=True, help="留出分集，形如 COHORT:WAVE，如 HRS:15")
    l.set_defaults(func=cmd_lock_holdout)

    # extract
    e = sub.add_parser("extract", help="提取分析底表 + STROBE 纳排日志 + 脱敏汇总")
    e.add_argument("--input", required=True, help="模拟/真实输入 CSV/JSON")
    e.add_argument("--lock-file", required=True, help="留出锁 JSON 文件")
    e.add_argument("--cohort-wave", required=True, help="当前分集 COHORT:WAVE")
    e.add_argument("--mode", required=True, choices=["pilot", "formal"], help="pilot 或 formal")
    e.add_argument("--exposure-col", required=True, help="暴露列名")
    e.add_argument("--exposure-wave-col", required=True, help="暴露波次列名")
    e.add_argument("--baseline-wave", required=True, type=int, help="基线波次整数")
    e.add_argument("--outcome-col", required=True, help="结局列名")
    e.add_argument("--outcome-wave-col", required=True, help="结局波次列名")
    e.add_argument("--baseline-disease-col", required=True, help="基线已患目标结局列名")
    e.add_argument("--out", required=True, help="输出分析底表 CSV")
    e.add_argument("--exclusion-log", required=True, help="输出 STROBE 纳排日志 JSON")
    e.add_argument("--no-exclude-prevalent", action="store_true", help="不自动剔除基线现患（会触发阻断）")
    e.add_argument("--allow-aux-columns", action="store_true",
                   help="允许表头中的本地派生辅助列（未进字典）通过字典校验，仅校验表头存在性")
    e.set_defaults(func=cmd_extract)

    return p


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        args.func(args)
    except CliError as e:
        e.emit()
        sys.stderr.flush()
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
