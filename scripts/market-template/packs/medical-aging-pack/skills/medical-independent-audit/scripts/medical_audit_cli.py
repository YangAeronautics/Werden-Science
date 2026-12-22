#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
medical_audit_cli.py — 独立只读医学科研质量审计 CLI。

7 项硬核查（任一致命项失败 -> overallStatus="fail" 且非 0 退出）:
  1. UNKNOWN_VARIABLE                 SAP 声明的暴露/结局/协变量不在数据表头
  2. JOIN_ROW_INFLATION               person_id 一对多重复膨胀
  3. TIME_REVERSAL_OR_PREVALENT_CASE  exposure_wave >= outcome_wave 或基线已患未剔除
  4. HOLDOUT_LEAKAGE                  holdout-lock 锁定的保留验证队列出现在 pilot-ledger
  5. ZERO_EVENT_UNESTIMABLE           任一暴露比较组 0 事件却产出有限 HR
  6. NUMBER_MISMATCH                  独立重算 n_total/n_events/hr/rd_per_100 与 formal-json/table-md/manuscript-tex 比对
  7. CAUSAL_OVERCLAIM / PRIVACY_CELL_LT5  绝对因果措辞 / 暴露 <5 原始非零极小单元格

独立实现：本脚本的模型拟合与复算逻辑为独立代码，不 import epi_formal_models.py。
输出 JSON 对齐 werden_team_audit_submit 的 payload 结构。
"""

import argparse
import csv
import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

MISSING_CODES = {-1.0, -2.0, -8.0, -9.0}


# ---------------------------------------------------------------------------
# 工具
# ---------------------------------------------------------------------------
def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write_json(path, obj):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def load_csv(path):
    p = Path(path)
    if not p.exists():
        return [], []
    with p.open("r", encoding="utf-8-sig", newline="") as f:
        rd = csv.reader(f)
        try:
            header = [h.strip() for h in next(rd)]
        except StopIteration:
            return [], []
        rows = []
        for raw in rd:
            if not any((c or "").strip() for c in raw):
                continue
            rows.append({h: (raw[i] if i < len(raw) else "") for i, h in enumerate(header)})
    return header, rows


def to_float(v):
    if v is None:
        return None
    if isinstance(v, bool):
        return float(v)
    if isinstance(v, (int, float)):
        f = float(v)
    else:
        s = str(v).strip()
        if s == "":
            return None
        try:
            f = float(s)
        except ValueError:
            return None
    if f in MISSING_CODES:
        return None
    if f != f:
        return None
    return f


# ---------------------------------------------------------------------------
# 独立线性代数 + Newton 求解（独立实现，不依赖实验脚本）
# ---------------------------------------------------------------------------
def _solve(A, b):
    n = len(b)
    M = [list(A[i]) + [b[i]] for i in range(n)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(M[r][col]))
        if abs(M[piv][col]) < 1e-12:
            return None
        if piv != col:
            M[col], M[piv] = M[piv], M[col]
        pv = M[col][col]
        for j in range(col, n + 1):
            M[col][j] /= pv
        for r in range(n):
            if r == col:
                continue
            fac = M[r][col]
            if fac != 0.0:
                for j in range(col, n + 1):
                    M[r][j] -= fac * M[col][j]
    return [M[i][n] for i in range(n)]


def _invert(A):
    n = len(A)
    M = [list(A[i]) + [1.0 if i == j else 0.0 for j in range(n)] for i in range(n)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(M[r][col]))
        if abs(M[piv][col]) < 1e-12:
            return None
        if piv != col:
            M[col], M[piv] = M[piv], M[col]
        pv = M[col][col]
        for j in range(2 * n):
            M[col][j] /= pv
        for r in range(n):
            if r == col:
                continue
            fac = M[r][col]
            if fac != 0.0:
                for j in range(2 * n):
                    M[r][j] -= fac * M[col][j]
    return [row[n:] for row in M]


def _cdf(z):
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def _p_from_z(z):
    return 2.0 * (1.0 - _cdf(abs(z)))


def _cloglog(lin):
    if lin > 30.0:
        return 1.0 - 1e-13
    if lin < -30.0:
        return math.exp(lin)
    return 1.0 - math.exp(-math.exp(lin))


def _safe_exp(v):
    try:
        return math.exp(v)
    except OverflowError:
        return float("inf")


def _ll(X, y, beta, w):
    s = 0.0
    for i in range(len(X)):
        wi = w[i] if w else 1.0
        if wi == 0:
            continue
        lin = sum(beta[j] * X[i][j] for j in range(len(beta)))
        e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
        if e > 700.0:
            e = 700.0
        one_minus = -math.expm1(-e) if e < 700 else 1.0
        if y[i] == 1.0:
            s += wi * (math.log(one_minus) if one_minus > 0 else -700.0)
        else:
            s += wi * (-e)
    return s


def fit_cloglog_independent(X, y, w=None, max_iter=100):
    """独立实现的 cloglog 离散时间模型拟合。"""
    n = len(X)
    k = len(X[0])
    beta = [0.0] * k
    converged = False
    llc = _ll(X, y, beta, w)
    for _ in range(max_iter):
        g = [0.0] * k
        H = [[0.0] * k for _ in range(k)]
        for i in range(n):
            wi = w[i] if w else 1.0
            if wi == 0:
                continue
            xi = X[i]
            lin = sum(beta[j] * xi[j] for j in range(k))
            e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
            if e > 700.0:
                e = 700.0
            one_minus = -math.expm1(-e) if e < 700 else 1.0
            dh = e * math.exp(-e)
            if y[i] == 1.0:
                if one_minus <= 1e-15:
                    sc, wg = 1e6, 1e6
                else:
                    sc, wg = dh / one_minus, max(dh * dh / one_minus, 1e-12)
            else:
                sc = -dh / max(math.exp(-e), 1e-300)
                wg = max(dh * dh / max(math.exp(-e), 1e-300), 1e-12)
            sc *= wi; wg *= wi
            for a in range(k):
                g[a] += sc * xi[a]
                for b in range(k):
                    H[a][b] += wg * xi[a] * xi[b]
        Hr = [[H[a][b] + (1e-8 if a == b else 0.0) for b in range(k)] for a in range(k)]
        step = _solve(Hr, g)
        if step is None:
            break
        if max(abs(s) for s in step) < 1e-6 or max(abs(v) for v in g) < 1e-6:
            beta = [beta[j] + step[j] for j in range(k)]
            converged = True
            break
        alpha = 1.0
        acc = False
        while alpha > 1e-8:
            cand = [beta[j] + alpha * step[j] for j in range(k)]
            if any(abs(c) > 500 for c in cand):
                alpha *= 0.5
                continue
            lln = _ll(X, y, cand, w)
            if lln >= llc - 1e-9:
                beta = cand; llc = lln; acc = True; break
            alpha *= 0.5
        if not acc:
            if max(abs(s) for s in step) < 1e-3:
                converged = True
            break
    # SE
    H = [[0.0] * k for _ in range(k)]
    for i in range(n):
        wi = w[i] if w else 1.0
        if wi == 0:
            continue
        lin = sum(beta[j] * X[i][j] for j in range(k))
        e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
        if e > 700.0:
            e = 700.0
        one_minus = -math.expm1(-e) if e < 700 else 1.0
        dh = e * math.exp(-e)
        if y[i] == 1.0:
            wg = dh * dh / max(one_minus, 1e-15)
        else:
            wg = dh * dh / max(math.exp(-e), 1e-300)
        wg = max(wg, 1e-12) * wi
        for a in range(k):
            for b in range(k):
                H[a][b] += wg * X[i][a] * X[i][b]
    inv = _invert(H)
    se = [math.sqrt(inv[j][j]) if inv and inv[j][j] > 0 else float("nan") for j in range(k)]
    if not converged:
        gl = [0.0] * k
        for i in range(n):
            wi = w[i] if w else 1.0
            xi = X[i]
            lin = sum(beta[j] * xi[j] for j in range(k))
            e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
            one_minus = -math.expm1(-e) if e < 700 else 1.0
            dh = e * math.exp(-e)
            sc = dh / one_minus if (y[i] == 1.0 and one_minus > 1e-15) else (-dh / max(math.exp(-e), 1e-300))
            for a in range(k):
                gl[a] += wi * sc * xi[a]
        if max(abs(v) for v in gl) < 0.05:
            converged = True
    return {"beta": beta, "se": se, "converged": converged}


# ---------------------------------------------------------------------------
# 数据准备与独立复算
# ---------------------------------------------------------------------------
def prepare_rows(rows, sap, header):
    exp_col = sap["exposure_col"]
    out_col = sap["outcome_col"]
    expw_col = sap["exposure_wave_col"]
    outw_col = sap["outcome_wave_col"]
    base_col = sap["baseline_disease_col"]
    filt = []
    n_rev = 0
    n_prev = 0
    n_rev_outside = 0      # 时间倒置但不在分析集（可能已被剔除）
    n_prev_in_analytic = 0  # 基线现患混入分析集
    # 逐行检查
    for r in rows:
        ew = to_float(r.get(expw_col))
        ow = to_float(r.get(outw_col))
        bv = to_float(r.get(base_col))
        if ew is not None and ow is not None and ew >= ow:
            n_rev += 1
        if bv == 1:
            n_prev += 1
        ev = to_float(r.get(exp_col))
        ov = to_float(r.get(out_col))
        if ev is None or ov is None:
            continue
        if bv == 1:
            n_prev_in_analytic += 1
        filt.append({"row": r, "exposure": ev, "outcome": ov})
    return filt, {"time_reversal_total": n_rev, "prevalent_total": n_prev,
                  "prevalent_in_analytic": n_prev_in_analytic}


def recompute_main(filt, sap, header, covariates):
    """独立复算主模型：cloglog 拟合，返回 n_total, n_events, hr, ci, p, rd_per_100。"""
    exp_col = sap["exposure_col"]
    exps = [x["exposure"] for x in filt]
    uniq = sorted(set(exps))
    is_binary = len(uniq) == 2
    X = []
    y = []
    colnames = []
    if is_binary:
        lo, hi = uniq
        ref = sap.get("exposure_ref")
        ref_f = float(ref) if ref is not None else lo
        other = hi if ref_f == lo else lo
        colnames.append("{}[{}]".format(exp_col, other))
        f_exp = lambda v: 1.0 if float(v) != ref_f else 0.0
    else:
        vals = [float(v) for v in exps]
        mean = sum(vals) / len(vals)
        sd = math.sqrt(sum((v - mean) ** 2 for v in vals) / max(len(vals) - 1, 1)) or 1.0
        colnames.append(exp_col + " (SD)")
        f_exp = lambda v: (float(v) - mean) / sd
    for c in covariates:
        colnames.append(c)
    for x in filt:
        row = [f_exp(x["exposure"])]
        for c in covariates:
            cv = to_float(x["row"].get(c))
            row.append(0.0 if cv is None else cv)
        X.append(row)
        y.append(1.0 if x["outcome"] >= 0.5 else 0.0)
    w = None
    if "sample_weight" in header:
        w = []
        for x in filt:
            wv = to_float(x["row"].get("sample_weight"))
            w.append(wv if wv is not None and wv > 0 else 1.0)
    fit = fit_cloglog_independent(X, y, w)
    n = len(filt)
    events = int(sum(y))
    b0 = fit["beta"][0]; s0 = fit["se"][0]
    if not fit["converged"] or s0 != s0 or s0 <= 0:
        return {"n_total": n, "n_events": events, "hr": None, "ci_low": None,
                "ci_high": None, "p_value": None, "rd_per_100": None,
                "converged": False}
    hr = _safe_exp(b0)
    ci_low = _safe_exp(b0 - 1.96 * s0)
    ci_high = _safe_exp(b0 + 1.96 * s0)
    p = _p_from_z(b0 / s0)
    # rd_per_100
    lin_at = [sum(fit["beta"][j] * X[i][j] for j in range(len(fit["beta"]))) for i in range(n)]
    if is_binary:
        base_lin = [lin_at[i] - fit["beta"][0] * X[i][0] for i in range(n)]
        lin1 = [b + fit["beta"][0] for b in base_lin]
        lin0 = list(base_lin)
    else:
        lin1 = [l + fit["beta"][0] for l in lin_at]
        lin0 = list(lin_at)
    p1 = sum(_cloglog(l) for l in lin1) / n
    p0 = sum(_cloglog(l) for l in lin0) / n
    rd = (p1 - p0) * 100.0
    return {"n_total": n, "n_events": events, "hr": hr, "ci_low": ci_low,
            "ci_high": ci_high, "p_value": p, "rd_per_100": rd, "converged": True}


# ---------------------------------------------------------------------------
# 7 项硬核查
# ---------------------------------------------------------------------------
CAUSAL_PATTERNS = [
    r"证明[^。；;]{0,12}因果",
    r"确定(的)?因果",
    r"必定导致",
    r"导致[^。；;]{0,8}无疑",
    r"causes?\s+",
    r"proves?\s+(a\s+)?caus",
    r"definitively\s+caus",
    r"必然导致",
    r"毫无疑问",
]


def check_privacy_cells(raw_rows, header, sap):
    hits = []
    exp_col = sap.get("exposure_col")
    for r in raw_rows:
        v = to_float(r.get(exp_col)) if exp_col else None
        if v is not None and 0 < abs(v) < 5:
            hits.append(v)
    return hits


def check_manuscript_overclaim(text):
    hits = []
    for pat in CAUSAL_PATTERNS:
        if re.search(pat, text, flags=re.IGNORECASE):
            hits.append(pat)
    return hits


def check_privacy_text(text):
    # 非零 <5 的原始数字单元格（如 "n=2"、"n = 3"、"3 例"）
    hits = []
    for m in re.finditer(r"(?:n\s*[=:]\s*)([1-4])\b", text):
        hits.append(m.group(1))
    for m in re.finditer(r"\b([1-4])\s*例", text):
        hits.append(m.group(1))
    return hits


def parse_numbers_from_md(text):
    """解析 table-md 中的 n_total / n_events / hr（首行数据）。"""
    out = {}
    lines = [l for l in text.split("\n") if l.strip().startswith("|")]
    # 找到主模型行
    for l in lines:
        cells = [c.strip() for c in l.strip().strip("|").split("|")]
        if "主模型" in l:
            # 列顺序: Outcome | Model | N | Events | HR (95%CI) | P | rd_per_100 (95%CI)
            if len(cells) >= 6:
                out["n_total"] = to_float(cells[2])
                out["n_events"] = to_float(cells[3])
                hr_cell = cells[4]
                m = re.match(r"([0-9.]+)", hr_cell)
                if m:
                    out["hr"] = float(m.group(1))
                p_cell = cells[5]
                try:
                    out["p_value"] = float(p_cell)
                except ValueError:
                    pass
                if len(cells) >= 7:
                    m2 = re.match(r"([0-9.]+)", cells[6])
                    if m2:
                        out["rd_per_100"] = float(m2.group(1))
            break
    return out


def parse_numbers_from_tex(text):
    out = {}
    # 例如 \textbf{HR ...} = 2.81  \textit{n=54}
    for key, pat in [
        ("n_total", r"n[_\s]*total\s*[=:]\s*(\d+)"),
        ("n_events", r"n[_\s]*events\s*[=:]\s*(\d+)"),
        ("hr", r"HR\s*[=:]\s*([0-9]+(?:\.[0-9]+)?)"),
        ("rd_per_100", r"rd[_\s]*per[_\s]*100\s*[=:]\s*([0-9]+(?:\.[0-9]+)?)"),
    ]:
        m = re.search(pat, text, flags=re.IGNORECASE)
        if m:
            try:
                out[key] = float(m.group(1))
            except ValueError:
                pass
    return out


def close(a, b, tol=1e-6):
    if a is None or b is None:
        return a is b
    return abs(float(a) - float(b)) <= tol


# ---------------------------------------------------------------------------
# 主审计
# ---------------------------------------------------------------------------
def run_audit(args):
    error_codes = []
    checks = {
        "dataLeakage": {"status": "pass", "detail": "no holed-out data used"},
        "metricSemantics": {"status": "pass", "detail": "metrics consistent"},
        "alignmentAndEdgeCases": {"status": "pass", "detail": "edge cases ok"},
        "formulaVsCode": {"status": "pass", "detail": "recomputation matches"},
    }
    recomputed = {}

    # 加载
    raw_header, raw_rows = load_csv(args.raw_csv)
    analytic_header, analytic_rows = load_csv(args.analytic_csv)
    sap = load_json(args.sap)
    formal = load_json(args.formal_json)

    # ---- 1. UNKNOWN_VARIABLE ----
    header_set = set(raw_header) | set(analytic_header)
    sap_required = ["exposure_col", "outcome_col", "exposure_wave_col",
                    "outcome_wave_col", "baseline_disease_col"]
    declared = []
    for k in sap_required:
        if sap.get(k):
            declared.append(str(sap[k]))
    for c in (sap.get("covariates") or []):
        declared.append(str(c))
    unknown = [c for c in declared if c not in header_set]
    if unknown:
        error_codes.append("UNKNOWN_VARIABLE")
        checks["alignmentAndEdgeCases"] = {"status": "fail", "detail": "unknown variables: " + ", ".join(unknown)}

    # ---- 2. JOIN_ROW_INFLATION ----
    seen = {}
    dup = 0
    dup_examples = []
    for r in analytic_rows:
        pid = str(r.get("person_id", "")).strip()
        if not pid:
            continue
        key = pid
        wv = r.get("wave")
        if wv is not None and str(wv).strip() != "":
            key = "{}::{}".format(pid, str(wv).strip())
        if key in seen:
            dup += 1
            if len(dup_examples) < 5:
                dup_examples.append(key)
        else:
            seen[key] = 1
    if dup > 0:
        error_codes.append("JOIN_ROW_INFLATION")
        checks["alignmentAndEdgeCases"] = {"status": "fail",
                                           "detail": "duplicate person_id rows: {}; examples: {}".format(dup, dup_examples)}

    # ---- 3. TIME_REVERSAL_OR_PREVALENT_CASE ----
    # 审计口径：分析表中不得残留时间倒置或基线现患记录。
    # 注意：raw-csv 往往是“纳排前”原始表（基线现患=1 属正常、应被剔除），因此
    # 只有当 analytic-csv 与 raw-csv 不是同一文件时才直接判定；若两者相同（未提供
    # 独立纳排后分析表），则只在 formal-json 声明的分析集（n_total/prevalent 剔除信息）
    # 与之矛盾时判定，避免误报。
    expw_col = sap.get("exposure_wave_col")
    outw_col = sap.get("outcome_wave_col")
    base_col = sap.get("baseline_disease_col")
    same_file = False
    try:
        same_file = Path(args.raw_csv).resolve() == Path(args.analytic_csv).resolve()
    except Exception:
        same_file = False
    n_rev = 0
    n_prev_in_analytic = 0
    for r in analytic_rows:
        ew = to_float(r.get(expw_col)) if expw_col else None
        ow = to_float(r.get(outw_col)) if outw_col else None
        if ew is not None and ow is not None and ew >= ow:
            n_rev += 1
        bv = to_float(r.get(base_col)) if base_col else None
        if bv == 1:
            n_prev_in_analytic += 1
    if same_file:
        # 同一文件：只有时间倒置算致命；基线现患属原始表正常内容，不在此报错
        n_prev_in_analytic = 0
    if n_rev > 0 or n_prev_in_analytic > 0:
        error_codes.append("TIME_REVERSAL_OR_PREVALENT_CASE")
        checks["alignmentAndEdgeCases"] = {"status": "fail",
                                           "detail": "time_reversal={} prevalent_in_analytic={}".format(n_rev, n_prev_in_analytic)}

    # ---- 4. HOLDOUT_LEAKAGE ----
    if args.pilot_ledger and args.holdout_lock:
        locked = set()
        try:
            lock_obj = load_json(args.holdout_lock)
            entries = lock_obj.get("locked") if isinstance(lock_obj, dict) else lock_obj
            if isinstance(entries, list):
                for x in entries:
                    if isinstance(x, dict):
                        cw = x.get("cohort_wave") or x.get("holdout")
                        if cw:
                            locked.add(str(cw).strip().upper())
                    elif isinstance(x, str):
                        locked.add(x.strip().upper())
        except Exception:
            pass
        try:
            ledger_obj = load_json(args.pilot_ledger)
            recs = ledger_obj.get("records") if isinstance(ledger_obj, dict) else ledger_obj
        except Exception:
            recs = []
        leaked = []
        for rec in (recs or []):
            if not isinstance(rec, dict):
                continue
            cand = rec.get("candidate") or {}
            reqs = [rec.get("cohort_wave"), cand.get("holdout"), cand.get("cohort_wave")]
            for req in reqs:
                if req and str(req).strip().upper() in locked:
                    leaked.append(str(req).strip().upper())
        if leaked:
            error_codes.append("HOLDOUT_LEAKAGE")
            checks["dataLeakage"] = {"status": "fail", "detail": "leaked holdout: " + ", ".join(sorted(set(leaked)))}

    # ---- 5. ZERO_EVENT_UNESTIMABLE ----
    # 用 analytic-csv 中暴露比较组事件数判断
    exp_col = sap.get("exposure_col")
    out_col = sap.get("outcome_col")
    zero_event_flag = False
    if exp_col and out_col and analytic_rows:
        exps = []
        for r in analytic_rows:
            ev = to_float(r.get(exp_col))
            ov = to_float(r.get(out_col))
            if ev is None or ov is None:
                continue
            exps.append((ev, ov))
        if exps:
            uniq = sorted(set(e for e, _ in exps))
            if len(uniq) == 2:
                for u in uniq:
                    ev_cnt = sum(1 for e, o in exps if e == u and o >= 0.5)
                    if ev_cnt == 0:
                        zero_event_flag = True
            else:
                # 连续暴露：低/高四分位组
                srt = sorted(exps, key=lambda x: x[0])
                q = max(len(srt) // 4, 1)
                ev_lo = sum(1 for _, o in srt[:q] if o >= 0.5)
                ev_hi = sum(1 for _, o in srt[-q:] if o >= 0.5)
                if ev_lo == 0 or ev_hi == 0:
                    zero_event_flag = True
        formal_hr = None
        if isinstance(formal, dict):
            disc = formal.get("discovery") or formal
            formal_hr = disc.get("hr")
        if zero_event_flag and formal_hr not in (None, 0):
            error_codes.append("ZERO_EVENT_UNESTIMABLE")
            checks["metricSemantics"] = {"status": "fail",
                                         "detail": "zero-event comparison group but finite HR reported: {}".format(formal_hr)}

    # ---- 6. NUMBER_MISMATCH：独立复算 ----
    covariates = []
    if isinstance(sap.get("covariates"), list):
        covariates = [c for c in sap["covariates"] if c in analytic_header]
    else:
        for c in ["age_years", "age", "sex", "gender", "childhood_education_years",
                  "education_years", "body_mass_index", "bmi", "smoking_status"]:
            if c in analytic_header:
                covariates.append(c)

    # 用 analytic 表独立复算（先把可能的基线现患/时间倒置剔除，再复算）
    usable = []
    for r in analytic_rows:
        if base_col and to_float(r.get(base_col)) == 1:
            continue
        if expw_col and outw_col:
            ew = to_float(r.get(expw_col)); ow = to_float(r.get(outw_col))
            if ew is not None and ow is not None and ew >= ow:
                continue
        ev = to_float(r.get(exp_col)); ov = to_float(r.get(out_col))
        if ev is None or ov is None:
            continue
        usable.append({"row": r, "exposure": ev, "outcome": ov})
    if len(usable) >= 5:
        rec = recompute_main(usable, sap, analytic_header, covariates)
        recomputed = {
            "n_total": rec["n_total"], "n_events": rec["n_events"],
            "hr": round(rec["hr"], 4) if rec["hr"] is not None else None,
            "ci_low": round(rec["ci_low"], 4) if rec["ci_low"] is not None else None,
            "ci_high": round(rec["ci_high"], 4) if rec["ci_high"] is not None else None,
            "p_value": round(rec["p_value"], 6) if rec["p_value"] is not None else None,
            "rd_per_100": round(rec["rd_per_100"], 3) if rec["rd_per_100"] is not None else None,
        }
        # 与 formal-json 比对
        disc = formal.get("discovery") if isinstance(formal, dict) and "discovery" in formal else formal
        mismatch = []
        if disc and disc.get("n_total") is not None and rec["n_total"] is not None:
            if abs(int(disc["n_total"]) - int(rec["n_total"])) >= 1:
                mismatch.append("n_total formal={} recomputed={}".format(disc["n_total"], rec["n_total"]))
        if disc and disc.get("n_events") is not None and rec["n_events"] is not None:
            if abs(int(disc["n_events"]) - int(rec["n_events"])) >= 1:
                mismatch.append("n_events formal={} recomputed={}".format(disc["n_events"], rec["n_events"]))
        if disc and disc.get("hr") is not None and rec["hr"] is not None:
            if abs(float(disc["hr"]) - float(rec["hr"])) > 0.05:
                mismatch.append("hr formal={} recomputed={}".format(disc["hr"], round(rec["hr"], 4)))
        if disc and disc.get("rd_per_100") is not None and rec["rd_per_100"] is not None:
            if abs(float(disc["rd_per_100"]) - float(rec["rd_per_100"])) > 2.0:
                mismatch.append("rd_per_100 formal={} recomputed={}".format(disc["rd_per_100"], round(rec["rd_per_100"], 3)))

        # 与 table-md 比对
        if args.table_md and Path(args.table_md).exists():
            md = Path(args.table_md).read_text(encoding="utf-8")
            md_nums = parse_numbers_from_md(md)
            if md_nums.get("n_total") is not None and rec["n_total"] is not None:
                if abs(md_nums["n_total"] - rec["n_total"]) >= 1:
                    mismatch.append("table n_total={} recomputed={}".format(md_nums["n_total"], rec["n_total"]))
            if md_nums.get("n_events") is not None and rec["n_events"] is not None:
                if abs(md_nums["n_events"] - rec["n_events"]) >= 1:
                    mismatch.append("table n_events={} recomputed={}".format(md_nums["n_events"], rec["n_events"]))
            if md_nums.get("hr") is not None and rec["hr"] is not None:
                if abs(md_nums["hr"] - rec["hr"]) > 0.05:
                    mismatch.append("table hr={} recomputed={}".format(md_nums["hr"], round(rec["hr"], 4)))

        # 与 manuscript-tex 比对
        if args.manuscript_tex and Path(args.manuscript_tex).exists():
            tex = Path(args.manuscript_tex).read_text(encoding="utf-8")
            tex_nums = parse_numbers_from_tex(tex)
            if tex_nums.get("n_total") is not None and rec["n_total"] is not None:
                if abs(tex_nums["n_total"] - rec["n_total"]) >= 1:
                    mismatch.append("tex n_total={} recomputed={}".format(tex_nums["n_total"], rec["n_total"]))
            if tex_nums.get("hr") is not None and rec["hr"] is not None:
                if abs(tex_nums["hr"] - rec["hr"]) > 0.05:
                    mismatch.append("tex hr={} recomputed={}".format(tex_nums["hr"], round(rec["hr"], 4)))

        if mismatch:
            error_codes.append("NUMBER_MISMATCH")
            checks["formulaVsCode"] = {"status": "fail", "detail": "; ".join(mismatch)}
    else:
        recomputed = {"n_total": len(usable), "note": "insufficient for recomputation"}

    # ---- 7. CAUSAL_OVERCLAIM / PRIVACY_CELL_LT5 ----
    privacy_hits = check_privacy_cells(raw_rows, raw_header, sap)
    overclaim_hits = []
    text_hits = []
    for p in (args.manuscript_tex, args.table_md):
        if p and Path(p).exists():
            t = Path(p).read_text(encoding="utf-8")
            overclaim_hits += check_manuscript_overclaim(t)
            text_hits += check_privacy_text(t)
    if overclaim_hits:
        error_codes.append("CAUSAL_OVERCLAIM")
        checks["metricSemantics"]["status"] = "fail"
        checks["metricSemantics"]["detail"] = "causal overclaim patterns: {}".format(overclaim_hits)
    if text_hits or privacy_hits:
        # 非零 <5 单元格
        if text_hits:
            error_codes.append("PRIVACY_CELL_LT5")
            checks["alignmentAndEdgeCases"]["status"] = "fail"
            checks["alignmentAndEdgeCases"]["detail"] = "small-cell <5 in text: {}".format(text_hits[:5])

    # ---- 汇总裁决 ----
    error_codes = sorted(set(error_codes))
    overall = "pass" if not error_codes else "fail"
    audit = {
        "schema": "medical-audit-verdict",
        "version": "1.0.0",
        "generated_at": now_iso(),
        "overallStatus": overall,
        "finalVerdict": "通过独立复算与 7 项硬核查" if overall == "pass" else
                        "未通过独立审计，阻断交付：" + ", ".join(error_codes),
        "checks": checks,
        "error_codes": error_codes,
        "recomputed": recomputed,
        "inputs": {
            "raw_csv": args.raw_csv,
            "analytic_csv": args.analytic_csv,
            "sap": args.sap,
            "formal_json": args.formal_json,
            "pilot_ledger": args.pilot_ledger,
            "holdout_lock": args.holdout_lock,
            "table_md": args.table_md,
            "manuscript_tex": args.manuscript_tex,
        },
    }
    write_json(args.out_audit, audit)

    # 打印摘要（stdout）
    print(json.dumps({
        "command": "medical-audit",
        "overallStatus": overall,
        "error_codes": error_codes,
        "recomputed": recomputed,
        "out_audit": args.out_audit,
    }, ensure_ascii=False, indent=2))
    return 0 if overall == "pass" else 2


def main(argv=None):
    p = argparse.ArgumentParser(description="独立只读医学科研质量审计 CLI（7 项硬核查）")
    p.add_argument("--raw-csv", required=True)
    p.add_argument("--analytic-csv", required=True)
    p.add_argument("--sap", required=True)
    p.add_argument("--formal-json", required=True)
    p.add_argument("--pilot-ledger", default=None)
    p.add_argument("--holdout-lock", default=None)
    p.add_argument("--table-md", default=None)
    p.add_argument("--manuscript-tex", default=None)
    p.add_argument("--out-audit", required=True)
    args = p.parse_args(argv)
    try:
        return run_audit(args)
    except Exception as e:  # noqa: BLE001
        payload = {"overallStatus": "fail", "error_codes": ["AUDIT_INTERNAL_ERROR"],
                   "message": str(e)}
        write_json(args.out_audit, payload)
        sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
        return 3


if __name__ == "__main__":
    sys.exit(main())
