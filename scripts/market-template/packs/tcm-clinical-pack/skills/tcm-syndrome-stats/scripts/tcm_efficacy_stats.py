#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tcm_efficacy_stats.py — 中医证候队列分组疗效统计（纯 Python 3 标准库）。

功能:
  - 校验 --sap 中 confirmed == true（未确认方案直接非 0 退出）；
  - 校验分组列/结局列在表头与标准字段字典中（UNKNOWN_VARIABLE）；
  - 检测 patient_id 重复膨胀（JOIN_ROW_INFLATION）与时间倒置（TIME_REVERSAL_OR_PREVALENT_CASE）；
  - 分组统计：二分类结局有效率（Wilson 95% CI、组间率差、Fisher 精确检验）或连续结局均值差；
  - 任何 0 < n < 5 的单元格自动掩码为 "<5"；缺失码(-1/-2/-8/-9 等)按缺失处理，不归入无效组；
  - 输出 JSON 中如实标注 runtime: "python"。
"""

import argparse
import csv
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
SKILL_DIR = SCRIPT_DIR.parent
PACK_DIR = SKILL_DIR.parent.parent            # workshop/tcm-clinical-pack
DICTIONARY_CSV = PACK_DIR / "datasets" / "tcm-syndrome-cohort" / "files" / "tcm_syndrome_dictionary.csv"

MISSING_CODES = {"-1", "-2", "-8", "-9", "", "NA", "NaN", "nan", "null", "None", "."}
MISSING_LABELS = {"-1": "未采集", "-2": "拒答/拒填", "-8": "不适用（未辨证/未评估）", "-9": "失访"}


class CliError(Exception):
    def __init__(self, code, message, detail=None, exit_code=1):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail or {}
        self.exit_code = exit_code

    def emit(self):
        sys.stderr.write(json.dumps({"error": self.code, "message": self.message, "detail": self.detail},
                                    ensure_ascii=False) + "\n")
        sys.stderr.flush()


def die(code, message, detail=None, exit_code=1):
    raise CliError(code, message, detail, exit_code)


def read_json(path):
    p = Path(path)
    if not p.exists():
        die("FILE_NOT_FOUND", "文件不存在: {}".format(path), exit_code=6)
    try:
        with p.open("r", encoding="utf-8-sig") as f:
            return json.load(f)
    except json.JSONDecodeError as e:
        die("INVALID_JSON", "JSON 解析失败: {} ({})".format(path, e), exit_code=6)


def load_dictionary_vars():
    if not DICTIONARY_CSV.exists():
        return set()
    with DICTIONARY_CSV.open("r", encoding="utf-8-sig", newline="") as f:
        return {r["variable_name"] for r in csv.DictReader(f) if r.get("variable_name")}


def read_table(path):
    p = Path(path)
    if not p.exists():
        die("FILE_NOT_FOUND", "输入表不存在: {}".format(path), exit_code=6)
    try:
        with p.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            header = reader.fieldnames or []
            rows = list(reader)
    except UnicodeDecodeError:
        die("INVALID_CSV", "输入表不是 UTF-8 编码: {}".format(path), exit_code=6)
    if not header:
        die("INVALID_CSV", "输入表缺少表头: {}".format(path), exit_code=6)
    return header, rows


def is_missing(v):
    return v is None or str(v).strip() in MISSING_CODES


def mask_n(n):
    if n is None:
        return None
    return "<5" if 0 < n < 5 else n


def mask_pct(pct, n):
    if n is None or (0 < n < 5):
        return "<5"
    return round(pct, 2)


def wilson_ci(x, n, z=1.959963984540054):
    if n <= 0:
        return None
    p = x / n
    denom = 1.0 + z * z / n
    center = (p + z * z / (2.0 * n)) / denom
    half = z * math.sqrt(p * (1.0 - p) / n + z * z / (4.0 * n * n)) / denom
    return (max(0.0, center - half), min(1.0, center + half))


def fisher_exact(a, b, c, d):
    """两样本二分类 Fisher 精确检验（双尾）。"""
    n1 = a + b
    n2 = c + d
    k = a + c
    n = n1 + n2
    if n == 0 or n1 == 0 or n2 == 0 or k == 0 or k == n:
        return 1.0

    def prob(x):
        return (math.comb(n1, x) * math.comb(n2, k - x)) / math.comb(n, k)

    lo = max(0, k - n2)
    hi = min(n1, k)
    obs = prob(a)
    total = sum(prob(x) for x in range(lo, hi + 1) if prob(x) <= obs + 1e-12)
    return min(1.0, total)


def t_two_sided_p(t_stat, df):
    """通过规则化不完全 Beta 函数计算双尾 t 检验 p 值（纯标准库）。"""
    if df <= 0 or t_stat is None:
        return None
    x = df / (df + t_stat * t_stat)
    a = df / 2.0
    b = 0.5
    return min(1.0, _betainc(a, b, x))


def _betainc(a, b, x, eps=1e-12, max_iter=500):
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    if x > (a + 1.0) / (a + b + 2.0):
        return 1.0 - _betainc(b, a, 1.0 - x, eps, max_iter)
    lbeta = math.lgamma(a) + math.lgamma(b) - math.lgamma(a + b)
    front = math.exp(a * math.log(x) + b * math.log(1.0 - x) - lbeta) / a
    f = 1.0
    c = 1.0
    d = 0.0
    for i in range(1, max_iter + 1):
        m = i // 2
        if i % 2 == 0:
            num = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m))
        else:
            num = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1))
        d = 1.0 + num * d
        if abs(d) < 1e-30:
            d = 1e-30
        d = 1.0 / d
        c = 1.0 + num / c
        if abs(c) < 1e-30:
            c = 1e-30
        f *= c * d
        if abs(1.0 - c * d) < eps:
            break
    return front * (f - 1.0)


def welch_t(xs, ys, mean_x, mean_y, var_x, var_y):
    nx, ny = len(xs), len(ys)
    if nx < 2 or ny < 2:
        return None, None
    se = math.sqrt(var_x / nx + var_y / ny)
    if se == 0:
        return None, None
    t_stat = (mean_x - mean_y) / se
    df = (var_x / nx + var_y / ny) ** 2 / ((var_x / nx) ** 2 / (nx - 1) + (var_y / ny) ** 2 / (ny - 1))
    return t_stat, df


def main(argv=None):
    ap = argparse.ArgumentParser(description="中医证候队列分组疗效统计（<5 自动脱敏）")
    ap.add_argument("--sap", required=True, help="研究方案 JSON（须 confirmed == true）")
    ap.add_argument("--csv", required=True, help="本地只读 CSV 输入表")
    ap.add_argument("--group-col", default="main_syndrome", help="分组列（默认 main_syndrome）")
    ap.add_argument("--outcome-col", default="outcome_improved", help="结局列（默认 outcome_improved）")
    ap.add_argument("--out-json", required=True)
    ap.add_argument("--out-table-md", required=True)
    args = ap.parse_args(argv)

    try:
        sap = read_json(args.sap)
        if not sap.get("confirmed", False):
            die("SAP_NOT_CONFIRMED", "研究方案尚未经研究者确认（sap.confirmed != true），拒绝运行确认性统计。")
        if sap.get("locked") is False:
            die("SAP_NOT_CONFIRMED", "研究方案已明确锁定为未就绪（sap.locked == false）。")

        header, rows = read_table(args.csv)
        dict_vars = load_dictionary_vars()
        for col in (args.group_col, args.outcome_col):
            if col not in header:
                die("UNKNOWN_VARIABLE", "请求字段不在输入表表头: {}".format(col),
                    {"column": col, "header": header}, exit_code=3)
            if dict_vars and col not in dict_vars:
                die("UNKNOWN_VARIABLE", "请求字段不在标准字段字典中: {}".format(col), {"column": col}, exit_code=3)

        if "patient_id" in header:
            ids = [r.get("patient_id") for r in rows if not is_missing(r.get("patient_id"))]
            dup = [k for k, v in Counter(ids).items() if v > 1]
            if dup:
                die("JOIN_ROW_INFLATION",
                    "patient_id 出现重复行（连接膨胀）: {} 个".format(len(dup)),
                    {"duplicates_sample": dup[:10], "duplicate_count": len(dup)}, exit_code=4)

        if "baseline_date" in header and "review_date" in header:
            bad = []
            for r in rows:
                b, rv = r.get("baseline_date"), r.get("review_date")
                if is_missing(b) or is_missing(rv):
                    continue
                if str(rv).strip() <= str(b).strip():
                    bad.append({"patient_id": r.get("patient_id"), "baseline_date": b, "review_date": rv})
            if bad:
                die("TIME_REVERSAL_OR_PREVALENT_CASE",
                    "复查日期不晚于基线日期（时间倒置）: {} 条".format(len(bad)),
                    {"sample": bad[:5]}, exit_code=5)

        groups = defaultdict(list)
        for r in rows:
            g = r.get(args.group_col)
            g = "MISSING" if is_missing(g) else str(g).strip()
            groups[g].append(r)

        outcome_values = {r.get(args.outcome_col) for r in rows if not is_missing(r.get(args.outcome_col))}
        is_binary = outcome_values.issubset({"0", "1"}) and bool(outcome_values)
        total = len(rows)
        missing_counts = Counter()

        result = {
            "runtime": "python",
            "r_available": False,
            "r_fallback": True,
            "input_file": str(args.csv),
            "group_col": args.group_col,
            "outcome_col": args.outcome_col,
            "outcome_type": "binary" if is_binary else "continuous",
            "n_total": total,
            "privacy": {"rule": "0 < n < 5 => '<5'", "applied": True},
            "groups": {},
        }

        if is_binary:
            pairs = []
            for g, grows in sorted(groups.items()):
                n_group = len(grows)
                valid = []
                for r in grows:
                    v = r.get(args.outcome_col)
                    if is_missing(v):
                        missing_counts[str(v).strip() if v is not None and str(v).strip() else "EMPTY"] += 1
                        continue
                    if str(v).strip() in ("0", "1"):
                        valid.append(int(str(v).strip()))
                    else:
                        missing_counts["INVALID_VALUE"] += 1
                n_valid = len(valid)
                n_events = sum(valid)
                rate = n_events / n_valid if n_valid else None
                ci = wilson_ci(n_events, n_valid) if n_valid else None
                entry = {
                    "n_group": mask_n(n_group),
                    "n_valid": mask_n(n_valid),
                    "n_events": mask_n(n_events),
                    "n_non_events": mask_n(n_valid - n_events) if n_valid else None,
                    "rate": round(rate, 4) if rate is not None and not (0 < n_valid < 5) else ("<5" if n_valid else None),
                    "ci95": [round(ci[0], 4), round(ci[1], 4)] if ci and not (0 < n_valid < 5) else ("<5" if n_valid else None),
                }
                result["groups"][g] = entry
                pairs.append((g, n_events, n_valid, n_group))

            if len(pairs) == 2:
                (g1, e1, v1, n1), (g2, e2, v2, n2) = pairs
                if v1 > 0 and v2 > 0:
                    r1, r2 = e1 / v1, e2 / v2
                    rd = r1 - r2
                    se = math.sqrt(r1 * (1 - r1) / v1 + r2 * (1 - r2) / v2)
                    p = fisher_exact(e1, v1 - e1, e2, v2 - e2)
                    result["comparison"] = {
                        "groups": [g1, g2],
                        "rate_diff": round(rd, 4),
                        "rate_diff_ci95": [round(rd - 1.959963984540054 * se, 4),
                                           round(rd + 1.959963984540054 * se, 4)],
                        "fisher_p": round(p, 6),
                    }
        else:
            for g, grows in sorted(groups.items()):
                n_group = len(grows)
                xs = []
                for r in grows:
                    v = r.get(args.outcome_col)
                    if is_missing(v):
                        missing_counts[str(v).strip() if v is not None and str(v).strip() else "EMPTY"] += 1
                        continue
                    try:
                        xs.append(float(v))
                    except ValueError:
                        missing_counts["INVALID_VALUE"] += 1
                n_valid = len(xs)
                mean = sum(xs) / n_valid if n_valid else None
                sd = None
                if n_valid >= 2 and mean is not None:
                    sd = math.sqrt(sum((x - mean) ** 2 for x in xs) / (n_valid - 1))
                ci = None
                if mean is not None and sd is not None and n_valid >= 2:
                    half = 1.959963984540054 * sd / math.sqrt(n_valid)
                    ci = [round(mean - half, 4), round(mean + half, 4)]
                safe = not (0 < n_valid < 5)
                result["groups"][g] = {
                    "n_group": mask_n(n_group),
                    "n_valid": mask_n(n_valid),
                    "mean": round(mean, 4) if mean is not None and safe else ("<5" if n_valid else None),
                    "sd": round(sd, 4) if sd is not None and safe else ("<5" if n_valid else None),
                    "ci95": ci if ci is not None and safe else ("<5" if n_valid else None),
                }
            gnames = sorted(result["groups"].keys())
            if len(gnames) == 2:
                g1, g2 = gnames
                xs1 = [float(r.get(args.outcome_col)) for r in groups[g1] if not is_missing(r.get(args.outcome_col))]
                xs2 = [float(r.get(args.outcome_col)) for r in groups[g2] if not is_missing(r.get(args.outcome_col))]
                if len(xs1) >= 2 and len(xs2) >= 2:
                    m1, m2 = sum(xs1) / len(xs1), sum(xs2) / len(xs2)
                    v1 = sum((x - m1) ** 2 for x in xs1) / (len(xs1) - 1)
                    v2 = sum((x - m2) ** 2 for x in xs2) / (len(xs2) - 1)
                    t_stat, df = welch_t(xs1, xs2, m1, m2, v1, v2)
                    p = t_two_sided_p(t_stat, df) if t_stat is not None else None
                    entry = {"groups": [g1, g2], "mean_diff": round(m1 - m2, 4) if t_stat is not None else None}
                    if p is not None:
                        entry["welch_t"] = round(t_stat, 4)
                        entry["welch_df"] = round(df, 2)
                        entry["welch_p"] = round(p, 6)
                    result["comparison"] = entry

        if "syndrome_definite" in header:
            result["syndrome_definite_counts"] = dict(Counter(
                str(r.get("syndrome_definite")).strip() for r in rows if not is_missing(r.get("syndrome_definite"))
            ))
        result["missing_code_counts"] = dict(sorted(missing_counts.items()))

        out_json = Path(args.out_json)
        out_json.parent.mkdir(parents=True, exist_ok=True)
        out_json.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

        lines = []
        lines.append("# 中医证候分组织疗效统计表\n")
        lines.append("- 分组变量：`{}`；结局变量：`{}`；结局类型：`{}`".format(
            args.group_col, args.outcome_col, result["outcome_type"]))
        lines.append("- 总样本：{} 行；`0 < n < 5` 单元格已按 `\"<5\"` 脱敏。".format(total))
        if is_binary:
            lines.append("")
            lines.append("| 组别 | n_group | n_valid | n_events | 有效率 | 95% CI |")
            lines.append("|---|---|---|---|---|---|")
            for g, e in result["groups"].items():
                lines.append("| {} | {} | {} | {} | {} | {} |".format(
                    g, e["n_group"], e["n_valid"], e["n_events"], e["rate"], e["ci95"]))
        else:
            lines.append("")
            lines.append("| 组别 | n_group | n_valid | 均值 | 标准差 | 95% CI |")
            lines.append("|---|---|---|---|---|---|")
            for g, e in result["groups"].items():
                lines.append("| {} | {} | {} | {} | {} | {} |".format(
                    g, e["n_group"], e["n_valid"], e["mean"], e["sd"], e["ci95"]))
        if "comparison" in result:
            c = result["comparison"]
            lines.append("")
            lines.append("- 组间比较（{} vs {}）：{}".format(
                c["groups"][0], c["groups"][1],
                json.dumps({k: v for k, v in c.items() if k != "groups"}, ensure_ascii=False)))
        if result["missing_code_counts"]:
            lines.append("")
            lines.append("- 缺失/未评估取值计数：" + json.dumps(result["missing_code_counts"], ensure_ascii=False))
        out_md = Path(args.out_table_md)
        out_md.parent.mkdir(parents=True, exist_ok=True)
        out_md.write_text("\n".join(lines) + "\n", encoding="utf-8")

        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except CliError as e:
        e.emit()
        return e.exit_code


if __name__ == "__main__":
    sys.exit(main())
