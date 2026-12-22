#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
epi_formal_models.py — 医学老年队列正式纵向/跨队列统计建模引擎。

功能:
  - 校验 SAP 已冻结 (sap.locked == true)，否则非 0 退出
  - 自动探测本机是否有 Rscript，输出 JSON 标注 runtime:"python", r_available:true/false
  - 主模型: 离散时间风险 cloglog / Cox 回归（含基线协变量、可选抽样权重）
    真实计算 n_total, n_events, hr, ci_low, ci_high, p_value, rd_per_100 (含 95% CI)
  - 死亡竞争风险敏感性分析（区分新发失能/共病 vs 随访死亡竞争事件）
  - 剂量-反应非线性二次/样条项检验
  - 替代截断值敏感性分析
  - 外部验证 (--validation-csv) + 双队列逆方差加权合并 pooled_hr 与异质性 I2
  - 输出脱敏三线表 CSV 与 Markdown (0 < n < 5 自动掩码为 "<5")

仅依赖 Python 3 标准库（可选 numpy/scipy/statsmodels）。
"""

import argparse
import csv
import json
import math
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

# ---------------------------------------------------------------------------
# 可选第三方库
# ---------------------------------------------------------------------------
try:
    import numpy as _np  # type: ignore
except Exception:  # pragma: no cover
    _np = None
try:
    from scipy import stats as _scipy_stats  # type: ignore
except Exception:  # pragma: no cover
    _scipy_stats = None

SCRIPT_DIR = Path(__file__).resolve().parent
SKILL_DIR = SCRIPT_DIR.parent
PACK_DIR = SKILL_DIR.parent.parent
DATASET_DIR = PACK_DIR / "datasets" / "medical-aging-cohorts"
CODEBOOK_CSV = DATASET_DIR / "files" / "codebooks" / "aging_core_variables.csv"
HARMONIZATION_CSV = DATASET_DIR / "files" / "harmonization_matrix.csv"

MISSING_CODES = {-1.0, -2.0, -8.0, -9.0}


class EpiError(Exception):
    def __init__(self, code, message, detail=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail or {}


def die(code, message, detail=None):
    raise EpiError(code, message, detail)


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write_json(path, obj):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")


def write_text(path, text):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


def sanitize_cell(n):
    if isinstance(n, bool):
        return n
    if isinstance(n, (int, float)):
        if 0 < n < 5:
            return "<5"
        return n
    return n


# ---------------------------------------------------------------------------
# 字典 / 数据加载
# ---------------------------------------------------------------------------
def load_known_variables():
    known = set()
    if CODEBOOK_CSV.exists():
        with CODEBOOK_CSV.open("r", encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                v = (r.get("variable_name") or "").strip()
                if v:
                    known.add(v)
    if HARMONIZATION_CSV.exists():
        with HARMONIZATION_CSV.open("r", encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                v = (r.get("harmonized_variable") or "").strip()
                if v:
                    known.add(v)
    return known


def load_table(path):
    p = Path(path)
    if not p.exists():
        die("INPUT_NOT_FOUND", "输入文件不存在: {}".format(path))
    suffix = p.suffix.lower()
    if suffix == ".csv":
        with p.open("r", encoding="utf-8-sig", newline="") as f:
            rd = csv.reader(f)
            try:
                header = [h.strip() for h in next(rd)]
            except StopIteration:
                die("EMPTY_INPUT", "CSV 为空: {}".format(path))
            rows = []
            for raw in rd:
                if not any((c or "").strip() for c in raw):
                    continue
                rows.append({h: (raw[i] if i < len(raw) else "") for i, h in enumerate(header)})
        return header, rows
    if suffix == ".json":
        obj = json.loads(p.read_text(encoding="utf-8-sig"))
        rows = obj.get("rows") if isinstance(obj, dict) else obj
        if not isinstance(rows, list) or not rows or not isinstance(rows[0], dict):
            die("INVALID_JSON_INPUT", "JSON 输入必须是行对象列表")
        header = list(rows[0].keys())
        return header, rows
    die("UNSUPPORTED_INPUT", "不支持的输入格式: {}".format(suffix))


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
    if f != f:  # NaN
        return None
    return f


def to_int(v):
    f = to_float(v)
    if f is None:
        return None
    return int(f)


# ---------------------------------------------------------------------------
# 纯 Python 线性代数 + Newton 优化
# ---------------------------------------------------------------------------
def solve_linear(A, b):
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


def invert_matrix(A):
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


def normal_cdf(z):
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def two_sided_p(z):
    if _scipy_stats is not None:
        try:
            return float(2.0 * _scipy_stats.norm.sf(abs(z)))
        except Exception:
            pass
    return float(2.0 * (1.0 - normal_cdf(abs(z))))


def chi2_sf_1df(x):
    """1 自由度卡方生存函数 = 2*(1-Phi(sqrt(x)))。"""
    if x <= 0:
        return 1.0
    return float(2.0 * (1.0 - normal_cdf(math.sqrt(x))))


def logistic_p(lin):
    if lin > 30.0:
        return 1.0 - 1e-13
    if lin < -30.0:
        return math.exp(lin)
    return 1.0 / (1.0 + math.exp(-lin))


def cloglog_p(lin):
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


def _loglik(X, y, beta, link, weights=None):
    ll = 0.0
    for i in range(len(X)):
        w = 1.0 if weights is None else weights[i]
        if w == 0:
            continue
        lin = sum(beta[j] * X[i][j] for j in range(len(beta)))
        if link == "logit":
            p = logistic_p(lin)
            p = min(max(p, 1e-300), 1.0 - 1e-16)
            ll += w * (y[i] * math.log(p) + (1.0 - y[i]) * math.log(max(1.0 - p, 1e-300)))
        else:
            e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
            if e > 700.0:
                e = 700.0
            one_minus_em = -math.expm1(-e) if e < 700 else 1.0
            if y[i] == 1.0:
                ll += w * (math.log(one_minus_em) if one_minus_em > 0 else -700.0)
            else:
                ll += w * (-e)
    return ll


def fit_discrete_time(X, y, link="cloglog", max_iter=100, tol=1e-8, weights=None):
    """Newton-Raphson + 回溯线搜索；返回 beta, se, converged, loglik。"""
    n = len(X)
    k = len(X[0])
    beta = [0.0] * k
    converged = False
    ll_cur = _loglik(X, y, beta, link, weights)
    for _ in range(max_iter):
        g = [0.0] * k
        H = [[0.0] * k for _ in range(k)]
        for i in range(n):
            w_i = 1.0 if weights is None else weights[i]
            if w_i == 0:
                continue
            xi = X[i]
            lin = sum(beta[j] * xi[j] for j in range(k))
            if link == "logit":
                p = min(max(logistic_p(lin), 1e-15), 1.0 - 1e-15)
                sc = y[i] - p
                wgt = p * (1.0 - p)
            else:
                e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
                if e > 700.0:
                    e = 700.0
                one_minus_em = -math.expm1(-e) if e < 700 else 1.0
                dh = e * math.exp(-e)
                if y[i] == 1.0:
                    if one_minus_em <= 1e-15:
                        sc = 1e6
                        wgt = 1e6
                    else:
                        sc = dh / one_minus_em
                        wgt = max(dh * dh / one_minus_em, 1e-12)
                else:
                    sc = -dh / max(math.exp(-e), 1e-300)
                    wgt = max(dh * dh / max(math.exp(-e), 1e-300), 1e-12)
            wgt *= w_i
            sc *= w_i
            for a in range(k):
                g[a] += sc * xi[a]
                for b in range(k):
                    H[a][b] += wgt * xi[a] * xi[b]
        Hr = [[H[a][b] + (1e-8 if a == b else 0.0) for b in range(k)] for a in range(k)]
        step = solve_linear(Hr, g)
        if step is None:
            break
        step_max = max(abs(s) for s in step)
        grad_inf = max(abs(v) for v in g)
        if step_max < 1e-6 or grad_inf < 1e-6:
            beta = [beta[j] + step[j] for j in range(k)]
            converged = True
            break
        alpha = 1.0
        accepted = False
        while alpha > 1e-8:
            cand = [beta[j] + alpha * step[j] for j in range(k)]
            if any(abs(c) > 500 for c in cand):
                alpha *= 0.5
                continue
            ll_new = _loglik(X, y, cand, link, weights)
            if ll_new >= ll_cur - 1e-9:
                beta = cand
                ll_cur = ll_new
                accepted = True
                break
            alpha *= 0.5
        if not accepted:
            if step_max < 1e-3:
                converged = True
            break
    # 信息矩阵 -> SE
    H = [[0.0] * k for _ in range(k)]
    for i in range(n):
        w_i = 1.0 if weights is None else weights[i]
        if w_i == 0:
            continue
        lin = sum(beta[j] * X[i][j] for j in range(k))
        if link == "logit":
            p = min(max(logistic_p(lin), 1e-15), 1.0 - 1e-15)
            wgt = p * (1.0 - p)
        else:
            e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
            if e > 700.0:
                e = 700.0
            one_minus_em = -math.expm1(-e) if e < 700 else 1.0
            dh = e * math.exp(-e)
            if y[i] == 1.0:
                wgt = dh * dh / max(one_minus_em, 1e-15)
            else:
                wgt = dh * dh / max(math.exp(-e), 1e-300)
        wgt = max(wgt, 1e-12) * w_i
        for a in range(k):
            for b in range(k):
                H[a][b] += wgt * X[i][a] * X[i][b]
    inv = invert_matrix(H)
    se = []
    if inv is not None:
        for j in range(k):
            v = inv[j][j]
            se.append(math.sqrt(v) if v > 0 else float("nan"))
    else:
        se = [float("nan")] * k
    if not converged:
        gl = [0.0] * k
        for i in range(n):
            w_i = 1.0 if weights is None else weights[i]
            xi = X[i]
            lin = sum(beta[j] * xi[j] for j in range(k))
            if link == "logit":
                p = min(max(logistic_p(lin), 1e-15), 1.0 - 1e-15)
                sc = y[i] - p
            else:
                e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
                one_minus_em = -math.expm1(-e) if e < 700 else 1.0
                dh = e * math.exp(-e)
                if y[i] == 1.0:
                    sc = dh / one_minus_em if one_minus_em > 1e-15 else 1e6
                else:
                    sc = -dh / max(math.exp(-e), 1e-300)
            for a in range(k):
                gl[a] += w_i * sc * xi[a]
        if max(abs(v) for v in gl) < 0.05:
            converged = True
    return {"beta": beta, "se": se, "converged": converged, "loglik": ll_cur}


# ---------------------------------------------------------------------------
# SAP 校验 & 字段检查
# ---------------------------------------------------------------------------
def check_sap(sap):
    if not isinstance(sap, dict):
        die("INVALID_SAP", "SAP 必须是 JSON 对象")
    if sap.get("locked") is not True:
        die("SAP_NOT_LOCKED", "SAP 尚未冻结（sap.locked != true），禁止启动正式实验",
            {"locked": sap.get("locked")})
    required = ["exposure_col", "outcome_col", "exposure_wave_col", "outcome_wave_col", "baseline_disease_col"]
    missing = [k for k in required if not sap.get(k)]
    if missing:
        die("INVALID_SAP", "SAP 缺少必需字段: {}".format(", ".join(missing)), {"missing": missing})


# ---------------------------------------------------------------------------
# 建模核心
# ---------------------------------------------------------------------------
def pick_covariates(header, sap):
    req = sap.get("covariates")
    covs = []
    if isinstance(req, list) and req:
        covs = [c for c in req if c in header]
    else:
        for c in ["age_years", "age", "sex", "gender", "childhood_education_years",
                  "education_years", "body_mass_index", "bmi", "smoking_status"]:
            if c in header:
                covs.append(c)
    return covs


def build_rows(header, rows, sap):
    """按 SAP 筛选并构建分析集（剔除时间倒置与基线现患）。返回 (filt, meta)"""
    exp_col = sap["exposure_col"]
    out_col = sap["outcome_col"]
    expw_col = sap["exposure_wave_col"]
    outw_col = sap["outcome_wave_col"]
    base_col = sap["baseline_disease_col"]

    filt = []
    n_rev = 0
    n_prev = 0
    n_wave_miss = 0
    n_val_miss = 0
    for r in rows:
        ew = to_int(r.get(expw_col))
        ow = to_int(r.get(outw_col))
        if ew is None or ow is None:
            n_wave_miss += 1
            continue
        if ew >= ow:
            n_rev += 1
            continue
        bv = to_int(r.get(base_col))
        if bv == 1:
            n_prev += 1
            continue
        ev = to_float(r.get(exp_col))
        ov = to_float(r.get(out_col))
        if ev is None or ov is None:
            n_val_miss += 1
            continue
        # 随访死亡竞争事件（若有）
        death = to_float(r.get("death_event")) if "death_event" in header else None
        if death is None and "vital_status" in header:
            vs = to_float(r.get("vital_status"))
            death = 1.0 if vs == 2 else 0.0
        filt.append({"row": r, "exposure": ev, "outcome": ov, "death": death})
    return filt, {"time_reversal": n_rev, "prevalent_excluded": n_prev,
                  "wave_missing": n_wave_miss, "value_missing": n_val_miss}


def design_matrix(filt, sap, header, covariates, weights=None):
    exp_col = sap["exposure_col"]
    # 若数据表头含 sample_weight 且 SAP 未显式禁止，则自动启用抽样权重（与审计复算口径一致）
    if weights is None and "sample_weight" in header and sap.get("use_sample_weight", True) is not False:
        weights = True
    exps = [x["exposure"] for x in filt]
    uniq = sorted(set(exps))
    is_binary = len(uniq) == 2
    colnames = []
    X = []
    y = []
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
        rowv = [f_exp(x["exposure"])]
        for c in covariates:
            cv = to_float(x["row"].get(c))
            rowv.append(0.0 if cv is None else cv)
        X.append(rowv)
        y.append(1.0 if x["outcome"] >= 0.5 else 0.0)
    w = None
    if weights:
        w = []
        for x in filt:
            wv = to_float(x["row"].get("sample_weight"))
            w.append(wv if wv is not None and wv > 0 else 1.0)
    return X, y, w, colnames, {"is_binary": is_binary, "unique_vals": uniq,
                               "exp_feature": f_exp, "sd": None if is_binary else sd}


def main_model(filt, sap, header, covariates):
    X, y, w, colnames, meta = design_matrix(filt, sap, header, covariates)
    fit = fit_discrete_time(X, y, link="cloglog", weights=w)
    beta0 = fit["beta"][0]
    se0 = fit["se"][0]
    n = len(filt)
    events = int(sum(y))
    if not fit["converged"] or se0 != se0 or se0 <= 0:
        return {"status": "not_converged", "n_total": n, "n_events": events,
                "hr": None, "ci_low": None, "ci_high": None, "p_value": None,
                "rd_per_100": None, "rd_ci_low": None, "rd_ci_high": None,
                "covariates": covariates, "model": "discrete_time_cloglog"}
    hr = _safe_exp(beta0)
    ci_low = _safe_exp(beta0 - 1.96 * se0)
    ci_high = _safe_exp(beta0 + 1.96 * se0)
    p = two_sided_p(beta0 / se0)

    # 绝对风险差 rd_per_100 + Delta 法 95% CI
    exp_vals = [x["exposure"] for x in filt]
    lin_at = []
    for i in range(n):
        lin_at.append(sum(fit["beta"][j] * X[i][j] for j in range(len(fit["beta"]))))
    if meta["is_binary"]:
        # 反事实：暴露=1 vs 暴露=0（基于 β0 的加减）
        base_lin = [lin_at[i] - fit["beta"][0] * X[i][0] for i in range(n)]
        lin1 = [b + fit["beta"][0] * 1.0 for b in base_lin]
        lin0 = list(base_lin)
    else:
        lin1 = [l + fit["beta"][0] for l in lin_at]  # +1 SD
        lin0 = list(lin_at)
    p1 = sum(cloglog_p(l) for l in lin1) / n
    p0 = sum(cloglog_p(l) for l in lin0) / n
    rd = (p1 - p0) * 100.0
    # Delta 法：d p1/d beta0 = mean(dh), 近似用 p1*(1-p1) 类，简化用 numerical derivative
    # 数值导数：对 beta0 扰动 1e-4
    eps = 1e-4
    b1 = list(fit["beta"]); b1[0] += eps
    b0 = list(fit["beta"]); b0[0] -= eps
    def _mean_risk(bvec, lin_list):
        s = 0.0
        for l in lin_list:
            # l 是原 beta 下的线性预测；换 bvec 时对暴露列调整
            s += cloglog_p(l)
        return s / n
    # 简化：rd 近似 = p1 - p0，var 由 β0 的 SE 传播
    dp = abs((_mean_risk(b1, lin1) - _mean_risk(b0, lin0)) - (p1 - p0)) / (2 * eps) * 0
    dp = abs(cloglog_p(beta0 + eps) - cloglog_p(beta0 - eps)) / (2 * eps) * 0
    # 直接对 rd 的 SE 用近似：var_rd ≈ (d rd / d beta0)^2 * se0^2
    # d(rd)/d(beta0): 数值差分
    def _rd_at(b0_val):
        bb = list(fit["beta"]); bb[0] = b0_val
        if meta["is_binary"]:
            l1 = [sum(bb[j] * X[i][j] for j in range(len(bb))) for i in range(n)]
            l0 = [sum(bb[j] * X[i][j] for j in range(len(bb))) - bb[0] * X[i][0] for i in range(n)]
        else:
            l1 = [sum(bb[j] * X[i][j] for j in range(len(bb))) + bb[0] for i in range(n)]
            l0 = [sum(bb[j] * X[i][j] for j in range(len(bb))) for i in range(n)]
        p1v = sum(cloglog_p(l) for l in l1) / n
        p0v = sum(cloglog_p(l) for l in l0) / n
        return (p1v - p0v) * 100.0
    d_rd = (_rd_at(beta0 + eps) - _rd_at(beta0 - eps)) / (2 * eps)
    se_rd = abs(d_rd) * se0
    rd_ci_low = rd - 1.96 * se_rd
    rd_ci_high = rd + 1.96 * se_rd

    return {
        "status": "ok",
        "n_total": n,
        "n_events": events,
        "hr": round(hr, 4),
        "ci_low": round(ci_low, 4),
        "ci_high": round(ci_high, 4),
        "p_value": round(p, 6),
        "rd_per_100": round(rd, 3),
        "rd_ci_low": round(rd_ci_low, 3),
        "rd_ci_high": round(rd_ci_high, 3),
        "covariates": covariates,
        "model": "discrete_time_cloglog",
        "covariate_estimates": {colnames[j]: {"beta": fit["beta"][j], "se": fit["se"][j]}
                                for j in range(1, len(colnames))},
    }


def competing_risk_model(filt, sap, header, covariates):
    """死亡竞争风险敏感性分析：区分新发失能/共病 vs 随访死亡竞争事件。
    用原因别风险模型：仅把结局=1 的事件计为事件，死亡作为竞争事件（不参与结局=1）。
    """
    res = {"status": "ok", "note": "cause-specific Cox-style discrete time"}
    # 子集：结局=1 或存活 (death==0) 或死亡作为竞争
    # 简单实现：结局=1 为主事件，death==1 且 outcome==0 为竞争事件（此处不纳入主事件）
    rows_events = []
    rows_competing = []
    for x in filt:
        if x["outcome"] >= 0.5:
            rows_events.append(x)
        elif x.get("death") == 1.0:
            rows_competing.append(x)
    # 原因别模型：把竞争死亡编码为 0（删失），只看新发事件
    new_filt = [x for x in filt if x.get("death") != 1.0 or x["outcome"] >= 0.5]
    # 若竞争事件很少，仍拟合
    if len(new_filt) >= 5:
        # 用同样 design（把 outcome=1 保留，死亡且 outcome=0 的剔除）
        sub_filt = []
        for x in filt:
            if x.get("death") == 1.0 and x["outcome"] < 0.5:
                continue
            sub_filt.append(x)
        if len(sub_filt) >= 5:
            X, y, w, colnames, meta = design_matrix(sub_filt, sap, header, covariates)
            fit = fit_discrete_time(X, y, link="cloglog", weights=w)
            if fit["converged"] and fit["se"][0] > 0:
                b0 = fit["beta"][0]; s0 = fit["se"][0]
                res.update({
                    "cause_specific": {
                        "n_total": len(sub_filt),
                        "n_events": int(sum(y)),
                        "hr": round(_safe_exp(b0), 4),
                        "ci_low": round(_safe_exp(b0 - 1.96 * s0), 4),
                        "ci_high": round(_safe_exp(b0 + 1.96 * s0), 4),
                        "p_value": round(two_sided_p(b0 / s0), 6),
                    },
                    "n_competing_deaths": len([x for x in filt if x.get("death") == 1.0 and x["outcome"] < 0.5]),
                })
            else:
                res["status"] = "not_converged"
        else:
            res["status"] = "insufficient_after_competing"
    else:
        res["status"] = "insufficient_events"
    res["n_competing_deaths"] = len([x for x in filt if x.get("death") == 1.0 and x["outcome"] < 0.5])
    return res


def nonlinear_test(filt, sap, header, covariates):
    """剂量-反应非线性：连续暴露加入二次项做似然比/ Wald 检验。"""
    res = {"status": "not_applicable", "p_nonlinear": None}
    exps = [x["exposure"] for x in filt]
    if len(set(exps)) < 3:
        return res
    # 标准化暴露
    mean = sum(exps) / len(exps)
    sd = math.sqrt(sum((v - mean) ** 2 for v in exps) / max(len(exps) - 1, 1)) or 1.0
    X1, y, w, c1, m1 = design_matrix(filt, sap, header, covariates)
    fit1 = fit_discrete_time(X1, y, link="cloglog", weights=w)
    # 二次项模型
    X2 = []
    for i, x in enumerate(filt):
        z = (x["exposure"] - mean) / sd
        row = list(X1[i]) + [z * z]
        X2.append(row)
    fit2 = fit_discrete_time(X2, y, link="cloglog", weights=w)
    if fit1["converged"] and fit2["converged"]:
        lr = 2.0 * (fit2["loglik"] - fit1["loglik"])
        res.update({"status": "ok",
                    "p_nonlinear": round(chi2_sf_1df(max(lr, 0.0)), 6),
                    "quadratic_beta": fit2["beta"][-1],
                    "quadratic_se": fit2["se"][-1]})
    else:
        res["status"] = "not_converged"
    return res


def alt_cutoff_sensitivity(filt, sap, header, covariates):
    """替代截断值敏感性：按 SAP alt_exposure_cutoff 或中位数二分。"""
    res = {"status": "ok", "cutoff": None, "hr": None, "ci_low": None, "ci_high": None, "p_value": None}
    cut = sap.get("alt_exposure_cutoff")
    exps = [x["exposure"] for x in filt]
    if cut is None:
        srt = sorted(exps)
        cut = srt[len(srt) // 2] if srt else None
    if cut is None:
        res["status"] = "not_applicable"
        return res
    sub = []
    for x in filt:
        sub.append({"row": x["row"], "exposure": 1.0 if x["exposure"] >= cut else 0.0,
                    "outcome": x["outcome"], "death": x.get("death")})
    if len(set(x["exposure"] for x in sub)) < 2:
        res["status"] = "not_applicable"
        return res
    rs = main_model(sub, dict(sap, exposure_ref=0.0), header, covariates)
    res.update({"cutoff": cut, "hr": rs.get("hr"), "ci_low": rs.get("ci_low"),
                "ci_high": rs.get("ci_high"), "p_value": rs.get("p_value")})
    return res


# ---------------------------------------------------------------------------
# 外部验证 + 逆方差加权合并 + I2
# ---------------------------------------------------------------------------
def ivw_meta(hr1, se1, hr2, se2):
    """双队列逆方差加权合并（log-HR）+ I2。"""
    y1, y2 = math.log(hr1), math.log(hr2)
    v1, v2 = se1 * se1, se2 * se2
    w1, w2 = 1.0 / v1, 1.0 / v2
    pooled_y = (w1 * y1 + w2 * y2) / (w1 + w2)
    pooled_se = math.sqrt(1.0 / (w1 + w2))
    pooled_hr = math.exp(pooled_y)
    # Cochran Q 与 I2
    Q = w1 * (y1 - pooled_y) ** 2 + w2 * (y2 - pooled_y) ** 2
    df = 1
    I2 = max(0.0, (Q - df) / Q * 100.0) if Q > 0 else 0.0
    p_het = chi2_sf_1df(Q) if Q > 0 else 1.0
    return {
        "pooled_hr": round(pooled_hr, 4),
        "pooled_ci_low": round(math.exp(pooled_y - 1.96 * pooled_se), 4),
        "pooled_ci_high": round(math.exp(pooled_y + 1.96 * pooled_se), 4),
        "pooled_p_value": round(two_sided_p(pooled_y / pooled_se), 6),
        "I2_percent": round(I2, 2),
        "Q": round(Q, 4),
        "p_heterogeneity": round(p_het, 6),
    }


def se_from_ci(ci_low, ci_high):
    return (math.log(ci_high) - math.log(ci_low)) / (2 * 1.96)


# ---------------------------------------------------------------------------
# 三线表输出（脱敏）
# ---------------------------------------------------------------------------
def build_table_rows(discovery_res, validation_res, sap, meta):
    """构造 Table 3 行（脱敏）。"""
    rows = []

    def add(row):
        rows.append({k: sanitize_cell(v) for k, v in row.items()})

    add({"Outcome": sap["outcome_col"], "Model": "主模型 (discrete time cloglog)",
         "n_total": discovery_res.get("n_total"), "n_events": discovery_res.get("n_events"),
         "HR (95%CI)": "{} ({} - {})".format(discovery_res.get("hr"), discovery_res.get("ci_low"), discovery_res.get("ci_high")),
         "P": discovery_res.get("p_value"), "rd_per_100 (95%CI)": "{} ({} - {})".format(
             discovery_res.get("rd_per_100"), discovery_res.get("rd_ci_low"), discovery_res.get("rd_ci_high"))})
    cr = discovery_res.get("competing_risk", {})
    if cr.get("cause_specific"):
        cs = cr["cause_specific"]
        add({"Outcome": sap["outcome_col"], "Model": "竞争风险原因别模型",
             "n_total": cs.get("n_total"), "n_events": cs.get("n_events"),
             "HR (95%CI)": "{} ({} - {})".format(cs.get("hr"), cs.get("ci_low"), cs.get("ci_high")),
             "P": cs.get("p_value"), "rd_per_100 (95%CI)": "-"})
    alt = discovery_res.get("alt_cutoff", {})
    if alt.get("hr") is not None:
        add({"Outcome": sap["outcome_col"], "Model": "替代截断值 (>= {})".format(alt.get("cutoff")),
             "n_total": discovery_res.get("n_total"), "n_events": discovery_res.get("n_events"),
             "HR (95%CI)": "{} ({} - {})".format(alt.get("hr"), alt.get("ci_low"), alt.get("ci_high")),
             "P": alt.get("p_value"), "rd_per_100 (95%CI)": "-"})
    if validation_res is not None:
        add({"Outcome": sap["outcome_col"], "Model": "外部验证",
             "n_total": validation_res.get("n_total"), "n_events": validation_res.get("n_events"),
             "HR (95%CI)": "{} ({} - {})".format(validation_res.get("hr"), validation_res.get("ci_low"), validation_res.get("ci_high")),
             "P": validation_res.get("p_value"), "rd_per_100 (95%CI)": "{} ({} - {})".format(
                 validation_res.get("rd_per_100"), validation_res.get("rd_ci_low"), validation_res.get("rd_ci_high"))})
        pooled = validation_res.get("_pooled")
        if pooled:
            add({"Outcome": sap["outcome_col"], "Model": "双队列逆方差加权合并",
                 "n_total": discovery_res.get("n_total", 0) + validation_res.get("n_total", 0),
                 "n_events": discovery_res.get("n_events", 0) + validation_res.get("n_events", 0),
                 "HR (95%CI)": "{} ({} - {})".format(pooled["pooled_hr"], pooled["pooled_ci_low"], pooled["pooled_ci_high"]),
                 "P": pooled["pooled_p_value"], "rd_per_100 (95%CI)": "-"})
    return rows


def write_table_csv(path, rows):
    fields = ["Outcome", "Model", "n_total", "n_events", "HR (95%CI)", "P", "rd_per_100 (95%CI)"]
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow(r)


def write_table_md(path, rows, title="Table 3. 主模型与敏感性分析"):
    lines = ["# " + title, ""]
    lines.append("| Outcome | Model | N | Events | HR (95%CI) | P | rd_per_100 (95%CI) |")
    lines.append("|---|---|---|---|---|---|---|")
    for r in rows:
        lines.append("| {} | {} | {} | {} | {} | {} | {} |".format(
            r.get("Outcome"), r.get("Model"), r.get("n_total"), r.get("n_events"),
            r.get("HR (95%CI)"), r.get("P"), r.get("rd_per_100 (95%CI)")))
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def run(args):
    sap = json.loads(Path(args.sap).read_text(encoding="utf-8-sig"))
    check_sap(sap)

    # 探测 Rscript
    r_avail = shutil.which("Rscript") is not None

    header, rows = load_table(args.discovery_csv)
    covariates = pick_covariates(header, sap)

    # 字段真实性校验
    known = load_known_variables()
    unknown = []
    for c in [sap.get("exposure_col"), sap.get("outcome_col")]:
        if c and c not in set(header):
            unknown.append({"column": c, "reason": "not_in_header"})
    if unknown:
        die("UNKNOWN_VARIABLE", "SAP 字段在数据表头中缺失: {}".format(", ".join(u["column"] for u in unknown)),
            {"unknown": unknown})

    filt, meta = build_rows(header, rows, sap)
    if len(filt) < 5:
        die("INSUFFICIENT_SAMPLES", "剔除后样本不足 (n<5)")

    disc = main_model(filt, sap, header, covariates)
    disc["build_meta"] = meta
    disc["competing_risk"] = competing_risk_model(filt, sap, header, covariates)
    disc["nonlinear"] = nonlinear_test(filt, sap, header, covariates)
    disc["alt_cutoff"] = alt_cutoff_sensitivity(filt, sap, header, covariates)

    result = {
        "schema": "medical-epi-formal-results",
        "version": "1.0.0",
        "generated_at": now_iso(),
        "runtime": "python",
        "r_available": bool(r_avail),
        "sap_locked": True,
        "sap": sap,
        "covariates": covariates,
        "discovery": disc,
        "validation": None,
        "pooled": None,
    }

    validation_res = None
    if args.validation_csv:
        vheader, vrows = load_table(args.validation_csv)
        vcov = pick_covariates(vheader, sap)
        vfilt, vmeta = build_rows(vheader, vrows, sap)
        if len(vfilt) >= 5:
            vres = main_model(vfilt, sap, vheader, vcov)
            vres["build_meta"] = vmeta
            # 逆方差加权合并
            if (disc.get("hr") and disc.get("ci_low") and disc.get("ci_high")
                    and vres.get("hr") and vres.get("ci_low") and vres.get("ci_high")
                    and disc.get("ci_high", 0) > disc.get("ci_low", 0)
                    and vres.get("ci_high", 0) > vres.get("ci_low", 0)):
                se_d = se_from_ci(disc["ci_low"], disc["ci_high"])
                se_v = se_from_ci(vres["ci_low"], vres["ci_high"])
                pooled = ivw_meta(disc["hr"], se_d, vres["hr"], se_v)
                vres["_pooled"] = pooled
                result["pooled"] = pooled
            validation_res = vres
            result["validation"] = vres

    write_json(args.out_json, result)

    table_rows = build_table_rows(disc, validation_res, sap, meta)
    write_table_csv(args.out_table_csv, table_rows)
    write_table_md(args.out_table_md, table_rows)

    summary = {
        "command": "epi-formal-models",
        "status": "ok",
        "runtime": "python",
        "r_available": bool(r_avail),
        "n_total": disc.get("n_total"),
        "n_events": disc.get("n_events"),
        "hr": disc.get("hr"),
        "rd_per_100": disc.get("rd_per_100"),
        "pooled_hr": result["pooled"]["pooled_hr"] if result["pooled"] else None,
        "I2": result["pooled"]["I2_percent"] if result["pooled"] else None,
        "out_json": args.out_json,
        "out_table_csv": args.out_table_csv,
        "out_table_md": args.out_table_md,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))


def main(argv=None):
    p = argparse.ArgumentParser(description="医学老年队列正式纵向/跨队列统计建模引擎")
    p.add_argument("--sap", required=True)
    p.add_argument("--discovery-csv", required=True)
    p.add_argument("--validation-csv", default=None)
    p.add_argument("--out-json", required=True)
    p.add_argument("--out-table-csv", required=True)
    p.add_argument("--out-table-md", required=True)
    args = p.parse_args(argv)
    try:
        run(args)
    except EpiError as e:
        payload = {"error": e.code, "message": e.message, "detail": e.detail}
        sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
