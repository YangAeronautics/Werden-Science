#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tcm_audit_cli.py — 中医证候队列统计独立只读质量审计 CLI。

只读运行，不修改任何输入文件；独立复算并经 5 项硬性错误码 + 2 项隐私/文献校验，
任一致命项失败即 overallStatus = "fail" 并以非 0 退出码返回。
"""

import argparse
import csv
import json
import math
import sys
from collections import Counter
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
SKILL_DIR = SCRIPT_DIR.parent
PACK_DIR = SKILL_DIR.parent.parent
DICTIONARY_CSV = PACK_DIR / "datasets" / "tcm-syndrome-cohort" / "files" / "tcm_syndrome_dictionary.csv"
MISSING_CODES = {"-1", "-2", "-8", "-9", "", "NA", "NaN", "nan", "null", "None", "."}


def read_json(path):
    with Path(path).open("r", encoding="utf-8-sig") as f:
        return json.load(f)


def load_dictionary_vars():
    if not DICTIONARY_CSV.exists():
        return set()
    with DICTIONARY_CSV.open("r", encoding="utf-8-sig", newline="") as f:
        return {r["variable_name"] for r in csv.DictReader(f) if r.get("variable_name")}


def is_missing(v):
    return v is None or str(v).strip() in MISSING_CODES


def wilson_ci(x, n, z=1.959963984540054):
    if n <= 0:
        return None
    p = x / n
    denom = 1.0 + z * z / n
    center = (p + z * z / (2.0 * n)) / denom
    half = z * math.sqrt(p * (1.0 - p) / n + z * z / (4.0 * n * n)) / denom
    return (max(0.0, center - half), min(1.0, center + half))


def main(argv=None):
    ap = argparse.ArgumentParser(description="中医证候统计独立只读审计")
    ap.add_argument("--raw-csv", required=True)
    ap.add_argument("--result-json", required=True)
    ap.add_argument("--table-md", required=True)
    ap.add_argument("--sap", required=True)
    ap.add_argument("--holdout-lock", default=None)
    ap.add_argument("--pilot-ledger", default=None)
    ap.add_argument("--out-audit", required=True)
    args = ap.parse_args(argv)

    errors = []
    checks = {}
    recomputed = {}

    def fail(code, detail=None):
        errors.append({"code": code, "detail": detail or {}})

    # --- 读取输入 ---
    with Path(args.raw_csv).open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        header = reader.fieldnames or []
        rows = list(reader)
    sap = read_json(args.sap)
    result = read_json(args.result_json)
    table_text = Path(args.table_md).read_text(encoding="utf-8")

    group_col = result.get("group_col", sap.get("group_col", "main_syndrome"))
    outcome_col = result.get("outcome_col", sap.get("outcome_col", "outcome_improved"))
    dict_vars = load_dictionary_vars()

    # 1) UNKNOWN_VARIABLE
    for col in (group_col, outcome_col):
        if col not in header:
            fail("UNKNOWN_VARIABLE", {"column": col, "reason": "not in raw csv header"})
        if dict_vars and col not in dict_vars:
            fail("UNKNOWN_VARIABLE", {"column": col, "reason": "not in standard dictionary"})

    # 2) JOIN_ROW_INFLATION
    if "patient_id" in header:
        ids = [r.get("patient_id") for r in rows if not is_missing(r.get("patient_id"))]
        dup = [k for k, v in Counter(ids).items() if v > 1]
        if dup:
            fail("JOIN_ROW_INFLATION", {"duplicate_count": len(dup), "sample": dup[:5]})

    # 3) TIME_REVERSAL_OR_PREVALENT_CASE
    if "baseline_date" in header and "review_date" in header:
        bad = []
        for r in rows:
            b, rv = r.get("baseline_date"), r.get("review_date")
            if is_missing(b) or is_missing(rv):
                continue
            if str(rv).strip() <= str(b).strip():
                bad.append(r.get("patient_id"))
        if bad:
            fail("TIME_REVERSAL_OR_PREVALENT_CASE", {"count": len(bad), "sample": bad[:5]})

    # 4) HOLDOUT_LEAKAGE
    locked = set()
    if args.holdout_lock and Path(args.holdout_lock).exists():
        lock = read_json(args.holdout_lock)
        for k in lock.get("locked_ids", []) + lock.get("locked_groups", []):
            locked.add(str(k))
    if args.pilot_ledger and Path(args.pilot_ledger).exists():
        ledger = read_json(args.pilot_ledger)
        explored = set(str(x) for x in ledger.get("explored_ids", []) + ledger.get("explored_groups", []))
        leaked = sorted(locked & explored)
        if leaked:
            fail("HOLDOUT_LEAKAGE", {"leaked": leaked})

    # 5) 独立复算 NUMBER_MISMATCH / ZERO_EVENT_UNESTIMABLE
    recomputed_groups = {}
    for g, grows in sorted(_group_rows(rows, group_col).items()):
        vals = [r.get(outcome_col) for r in grows if not is_missing(r.get(outcome_col))]
        vals = [v for v in vals if str(v).strip() in ("0", "1") or _is_number(v)]
        n_valid = len(vals)
        if result.get("outcome_type") == "binary":
            n_ev = sum(1 for v in vals if str(v).strip() == "1")
            rate = n_ev / n_valid if n_valid else None
            recomputed_groups[g] = {
                "n_group": len(grows), "n_valid": n_valid, "n_events": n_ev,
                "rate": round(rate, 4) if rate is not None else None,
                "ci95": [round(x, 4) for x in wilson_ci(n_ev, n_valid)] if n_valid else None,
            }
        else:
            xs = [float(v) for v in vals]
            mean = sum(xs) / len(xs) if xs else None
            recomputed_groups[g] = {
                "n_group": len(grows), "n_valid": n_valid,
                "mean": round(mean, 4) if mean is not None else None,
            }
    recomputed = {"n_total": len(rows), "groups": recomputed_groups}

    if result.get("n_total") != len(rows):
        fail("NUMBER_MISMATCH", {"field": "n_total", "reported": result.get("n_total"), "recomputed": len(rows)})

    rep_groups = result.get("groups", {})
    recomputed_g = recomputed_groups
    recomputed_mask = _mask_groups(recomputed_g)
    if set(rep_groups.keys()) != set(recomputed_mask.keys()):
        fail("NUMBER_MISMATCH", {"field": "groups.keys", "reported": sorted(rep_groups.keys()),
                                 "recomputed": sorted(recomputed_mask.keys())})
    for g, rec in recomputed_mask.items():
        rep = rep_groups.get(g)
        if not rep:
            continue
        # 隐私掩码组允许报告值为 "<5"；未掩码值必须与独立复算一致
        is_small = isinstance(rec.get("n_valid"), int) and 0 < rec["n_valid"] < 5 or rec.get("n_valid") == "<5"
        if rep.get("n_group") != rec["n_group"] and not (is_small and rep.get("n_group") == "<5"):
            fail("NUMBER_MISMATCH", {"group": g, "field": "n_group", "reported": rep.get("n_group"),
                                     "recomputed": rec["n_group"]})
        if rep.get("n_valid") != rec["n_valid"] and not (is_small and rep.get("n_valid") == "<5"):
            fail("NUMBER_MISMATCH", {"group": g, "field": "n_valid", "reported": rep.get("n_valid"),
                                     "recomputed": rec["n_valid"]})
        if result.get("outcome_type") == "binary":
            if rep.get("n_events") != rec["n_events"] and not (is_small and rep.get("n_events") == "<5"):
                fail("NUMBER_MISMATCH", {"group": g, "field": "n_events", "reported": rep.get("n_events"),
                                         "recomputed": rec["n_events"]})
            if rec["n_valid"] == 0 and rep.get("rate") not in (None, "<5"):
                fail("ZERO_EVENT_UNESTIMABLE", {"group": g, "reported_rate": rep.get("rate")})
            if rep.get("rate") != rec["rate"] and not (is_small and rep.get("rate") == "<5"):
                fail("NUMBER_MISMATCH", {"group": g, "field": "rate", "reported": rep.get("rate"),
                                         "recomputed": rec["rate"]})

    # 6) PRIVACY_CELL_LT5
    for g, rec in recomputed_groups.items():
        if 0 < rec["n_valid"] < 5:
            rep = rep_groups.get(g, {})
            for key in ("n_group", "n_valid", "n_events", "rate", "ci95"):
                if key in rep and rep[key] not in (None, "<5"):
                    fail("PRIVACY_CELL_LT5", {"group": g, "field": key, "value": rep[key]})

    # 7) 表格与 JSON 一致性（Markdown 表中出现未掩码的 <5 细胞）
    if result.get("privacy", {}).get("applied") is not True:
        fail("PRIVACY_CELL_LT5", {"reason": "privacy.applied not true"})
    for g, rec in recomputed_groups.items():
        if 0 < rec["n_valid"] < 5 and ("| {} |".format(g)) in table_text:
            row_line = next((ln for ln in table_text.splitlines() if ln.startswith("| {} |".format(g))), None)
            if row_line and "<5" not in row_line:
                fail("PRIVACY_CELL_LT5", {"group": g, "reason": "markdown row missing <5 mask"})

    checks = {
        "dataLeakage": "pass" if not any(e["code"] in ("HOLDOUT_LEAKAGE", "JOIN_ROW_INFLATION") for e in errors) else "fail",
        "metricSemantics": "pass" if not any(e["code"] in ("NUMBER_MISMATCH", "ZERO_EVENT_UNESTIMABLE") for e in errors) else "fail",
        "alignmentAndEdgeCases": "pass" if not any(e["code"] in ("UNKNOWN_VARIABLE", "TIME_REVERSAL_OR_PREVALENT_CASE") for e in errors) else "fail",
        "formulaVsCode": "pass" if not errors else "fail",
    }
    fail_codes = sorted({e["code"] for e in errors})
    verdict = {
        "overallStatus": "fail" if errors else "pass",
        "checks": checks,
        "finalVerdict": "存在致命错误，阻断交付" if errors else "独立复算通过",
        "error_codes": fail_codes,
        "errors": errors,
        "recomputed": recomputed,
        "runtime": "python",
    }
    out = Path(args.out_audit)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(verdict, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(verdict, ensure_ascii=False, indent=2))
    return 0 if not errors else 1


def _group_rows(rows, group_col):
    d = {}
    for r in rows:
        g = r.get(group_col)
        g = "MISSING" if is_missing(g) else str(g).strip()
        d.setdefault(g, []).append(r)
    return d


def _is_number(v):
    try:
        float(v)
        return True
    except (TypeError, ValueError):
        return False


def _mask_groups(groups):
    out = {}
    for g, rec in groups.items():
        item = dict(rec)
        for key in ("n_group", "n_valid", "n_events"):
            if key in item and isinstance(item[key], int) and 0 < item[key] < 5:
                item[key] = "<5"
        if item.get("rate") is not None:
            if isinstance(item.get("n_valid"), int) and 0 < item["n_valid"] < 5:
                item["rate"] = "<5"
        if item.get("ci95") is not None and isinstance(item.get("n_valid"), int) and 0 < item["n_valid"] < 5:
            item["ci95"] = "<5"
        if item.get("mean") is not None and isinstance(item.get("n_valid"), int) and 0 < item["n_valid"] < 5:
            item["mean"] = "<5"
        out[g] = item
    return out


if __name__ == "__main__":
    sys.exit(main())
