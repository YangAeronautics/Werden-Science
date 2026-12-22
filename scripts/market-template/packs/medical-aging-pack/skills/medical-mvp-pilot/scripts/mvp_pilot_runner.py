#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
mvp_pilot_runner.py — 医学老年队列 MVP 分层试跑确定性脚本（T0–T3 + BH-FDR + 阴性全留痕 + 六维建议书）。

仅依赖 Python 3 标准库（可选 numpy/scipy/statsmodels；无第三方库时使用内置纯 Python
离散时间风险 cloglog/logistic 模型与牛顿迭代求解器，绝不崩溃、绝不伪造常数）。

子步骤:
  - 留出集硬锁检查（命中已锁定分集立即 HOLDOUT_LOCKED 非 0 退出）
  - T0 可行性核验（UNKNOWN_VARIABLE / TRUE_REVERSAL / 基线现患剔除 / ZERO_EVENT_UNESTIMABLE）
  - T1 主效应初筛（离散时间 cLoglog 离散风险模型 -> effect_hr / ci_low / ci_high / p_value / rd_per_100）
  - T2 分层/趋势（亚组一致性 + 剂量趋势 Cuzick 检验）
  - T3 替代定义稳健性（替代结局或暴露截断值方向一致性）
  - BH-FDR q_value（对所有进入 T1 候选）
  - 100% 阴性全留痕台账 JSON + 六维《选题建议书》Markdown
"""

import argparse
import csv
import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path

# ---------------------------------------------------------------------------
# 第三方库探测（可选）
# ---------------------------------------------------------------------------
try:
    import numpy as _np  # type: ignore
except Exception:  # pragma: no cover
    _np = None

try:
    from scipy import stats as _scipy_stats  # type: ignore
except Exception:  # pragma: no cover
    _scipy_stats = None


# ---------------------------------------------------------------------------
# 路径常量（全部相对包内）
# ---------------------------------------------------------------------------
SCRIPT_DIR = Path(__file__).resolve().parent            # skills/medical-mvp-pilot/scripts
SKILL_DIR = SCRIPT_DIR.parent                           # skills/medical-mvp-pilot
PACK_DIR = SKILL_DIR.parent.parent                      # workshop/medical-aging-pack
DATASET_DIR = PACK_DIR / "datasets" / "medical-aging-cohorts"
CODEBOOK_CSV = DATASET_DIR / "files" / "codebooks" / "aging_core_variables.csv"
HARMONIZATION_CSV = DATASET_DIR / "files" / "harmonization_matrix.csv"

# 缺失码（与死亡结局严格区分）
MISSING_CODES = {-1, -2, -8, -9}


class PilotError(Exception):
    def __init__(self, code, message, detail=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail or {}


def die(code, message, detail=None):
    raise PilotError(code, message, detail)


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write_json(path, obj):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


def write_text(path, text):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("w", encoding="utf-8") as f:
        f.write(text)


# ---------------------------------------------------------------------------
# 字典加载（用于字段真实性核验）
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


# ---------------------------------------------------------------------------
# 数据加载
# ---------------------------------------------------------------------------
def load_table(path):
    p = Path(path)
    if not p.exists():
        die("INPUT_NOT_FOUND", "输入文件不存在: {}".format(path))
    suffix = p.suffix.lower()
    if suffix == ".csv":
        with p.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.reader(f)
            try:
                header = [h.strip() for h in next(reader)]
            except StopIteration:
                die("EMPTY_INPUT", "CSV 输入为空: {}".format(path))
            rows = []
            for raw in reader:
                if not any((c or "").strip() for c in raw):
                    continue
                rows.append({h: (raw[i] if i < len(raw) else "") for i, h in enumerate(header)})
        return header, rows
    if suffix == ".json":
        obj = json.loads(p.read_text(encoding="utf-8-sig"))
        rows = obj.get("rows") if isinstance(obj, dict) else obj
        if not isinstance(rows, list) or not rows or not isinstance(rows[0], dict):
            die("INVALID_JSON_INPUT", "JSON 输入必须是行对象列表或含 rows 字段的对象")
        header = list(rows[0].keys())
        for r in rows:
            for k in r.keys():
                if k not in header:
                    header.append(k)
        return header, rows
    if suffix in (".dta", ".sav", ".sas7bdat", ".xpt"):
        try:
            import pyreadstat  # type: ignore
        except ImportError:
            die("PYREADSTAT_REQUIRED", "读取 {} 需要 pyreadstat（pip install pyreadstat）".format(suffix))
        df, _meta = pyreadstat.read_file(str(p))
        return list(df.columns), df.to_dict(orient="records")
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
    return int(f)


def clean_missing(v):
    """把字符串数值转 int/float 并识别特殊缺失码；返回 None 表示缺失。"""
    if v is None:
        return None
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        f = float(v)
        if f in (-1.0, -2.0, -8.0, -9.0):
            return None
        return v
    s = str(v).strip()
    if s == "":
        return None
    try:
        f = float(s)
    except ValueError:
        return s
    if f in (-1.0, -2.0, -8.0, -9.0):
        return None
    return int(f) if f.is_integer() else f


# ---------------------------------------------------------------------------
# 线性代数与数值优化（纯 Python 兜底）
# ---------------------------------------------------------------------------
def mat_vec(M, v):
    return [sum(M[i][j] * v[j] for j in range(len(v))) for i in range(len(M))]


def solve_linear(A, b):
    """高斯消元求解 Ax=b，带部分主元；奇异返回 None。"""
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
    """正态双侧 p 值（`_scipy_stats` 可用时可切换 t 分布）。"""
    if _scipy_stats is not None:
        try:
            return float(2.0 * _scipy_stats.norm.sf(abs(z)))
        except Exception:
            pass
    return float(2.0 * (1.0 - normal_cdf(abs(z))))


def t_two_sided_p(t, df):
    if _scipy_stats is not None and df > 0:
        try:
            return float(2.0 * _scipy_stats.t.sf(abs(t), df))
        except Exception:
            pass
    return two_sided_p(t)


# ---------------------------------------------------------------------------
# 离散时间风险模型：cloglog 与 logistic（IRLS/Newton）
# ---------------------------------------------------------------------------
def cloglog_p(lin):
    """cloglog 链接：h = 1 - exp(-exp(lin))。"""
    if lin > 30.0:
        return 1.0 - 1e-13
    if lin < -30.0:
        return math.exp(lin)
    e = math.exp(lin)
    return 1.0 - math.exp(-e)


def logistic_p(lin):
    if lin > 30.0:
        return 1.0 - 1e-13
    if lin < -30.0:
        return math.exp(lin)
    return 1.0 / (1.0 + math.exp(-lin))


def _loglik(X, y, beta, link):
    """离散时间风险模型的 log-likelihood（稳定计算）。"""
    ll = 0.0
    for i in range(len(X)):
        lin = sum(beta[j] * X[i][j] for j in range(len(beta)))
        if link == "logit":
            p = logistic_p(lin)
            p = min(max(p, 1e-300), 1.0 - 1e-16)
            ll += y[i] * math.log(p) + (1.0 - y[i]) * math.log(max(1.0 - p, 1e-300))
        else:
            # log h = log(1 - exp(-exp(eta))), log(1-h) = -exp(eta)
            e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
            if e > 700.0:
                e = 700.0
            one_minus_em = -math.expm1(-e) if e < 700 else 1.0  # 1 - exp(-e)
            if y[i] == 1.0:
                if one_minus_em <= 0:
                    ll += -700.0
                else:
                    ll += math.log(one_minus_em)
            else:
                ll += -e
    return ll


def fit_discrete_time(X, y, link="cloglog", max_iter=100, tol=1e-9):
    """Newton-Raphson + 回溯线搜索拟合离散时间风险模型（cloglog 或 logit），
    返回 dict: beta (list), se (list), converged(bool), n, events。
    收敛判据：牛顿步最大绝对值 < tol；发散时返回未收敛标记，绝不伪造系数。
    """
    n = len(X)
    k = len(X[0])
    beta = [0.0] * k
    converged = False
    ll_cur = _loglik(X, y, beta, link)
    for it in range(max_iter):
        g = [0.0] * k
        H = [[0.0] * k for _ in range(k)]
        for i in range(n):
            xi = X[i]
            lin = sum(beta[j] * xi[j] for j in range(k))
            if link == "logit":
                p = min(max(logistic_p(lin), 1e-15), 1.0 - 1e-15)
                w = p * (1.0 - p)
                sc = y[i] - p
            else:
                e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
                if e > 700.0:
                    e = 700.0
                one_minus_em = -math.expm1(-e) if e < 700 else 1.0
                dh = e * math.exp(-e)  # d h / d eta
                if y[i] == 1.0:
                    if one_minus_em <= 1e-15:
                        sc = 1e6
                        w = 1e6
                    else:
                        sc = dh / one_minus_em
                        w = max(dh * dh / one_minus_em, 1e-12)
                else:
                    sc = -dh / max(math.exp(-e), 1e-300)
                    w = max(dh * dh / max(math.exp(-e), 1e-300), 1e-12)
            for a in range(k):
                g[a] += sc * xi[a]
                for b in range(k):
                    H[a][b] += w * xi[a] * xi[b]
        # 阻尼：H + lambda*I 防奇异
        ridge = 1e-8
        Hr = [[H[a][b] + (ridge if a == b else 0.0) for b in range(k)] for a in range(k)]
        step = solve_linear(Hr, g)
        if step is None:
            break
        # 已接近最优：步长足够小即判收敛（浮点噪声下允许 ll 微降）
        step_max = max(abs(s) for s in step)
        grad_inf = max(abs(v) for v in g)
        if step_max < 1e-6 or grad_inf < 1e-6:
            beta = [beta[j] + step[j] for j in range(k)]
            converged = True
            break
        # 回溯线搜索
        alpha = 1.0
        accepted = False
        while alpha > 1e-8:
            cand_beta = [beta[j] + alpha * step[j] for j in range(k)]
            # 防溢出
            if any(abs(cand_beta[j]) > 500 for j in range(k)):
                alpha *= 0.5
                continue
            ll_new = _loglik(X, y, cand_beta, link)
            if ll_new >= ll_cur - 1e-9:
                beta = cand_beta
                ll_cur = ll_new
                accepted = True
                break
            alpha *= 0.5
        if not accepted:
            # 无法再改进：若步长大致很小视为收敛，否则发散
            if max(abs(s) for s in step) < 1e-3:
                converged = True
            break
    # 最终收敛判定（容错数值噪声）：最大 |beta_j| 已稳定且梯度范数很小
    if not converged:
        # 重新计算一次梯度范数
        gl = [0.0] * k
        for i in range(n):
            xi = X[i]
            lin = sum(beta[j] * xi[j] for j in range(k))
            if link == "logit":
                p = min(max(logistic_p(lin), 1e-15), 1.0 - 1e-15)
                sc = y[i] - p
            else:
                e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
                if e > 700.0:
                    e = 700.0
                one_minus_em = -math.expm1(-e) if e < 700 else 1.0
                dh = e * math.exp(-e)
                if y[i] == 1.0:
                    sc = dh / one_minus_em if one_minus_em > 1e-15 else 1e6
                else:
                    sc = -dh / max(math.exp(-e), 1e-300)
            for a in range(k):
                gl[a] += sc * xi[a]
        if max(abs(v) for v in gl) < 0.05:
            converged = True
    return _finalize_fit(X, y, beta, link, converged)


def _finalize_fit(X, y, beta, link, converged):
    n = len(X)
    k = len(X[0])
    H = [[0.0] * k for _ in range(k)]
    for i in range(n):
        lin = sum(beta[j] * X[i][j] for j in range(k))
        if link == "logit":
            p = logistic_p(lin)
            w = max(p * (1.0 - p), 1e-12)
        else:
            e = math.exp(min(lin, 30.0)) if lin > -30.0 else math.exp(lin)
            if e > 700:
                e = 700.0
            h = cloglog_p(lin)
            dh = e * math.exp(-e) if e < 700 else 0.0
            w = dh * dh / max(h, 1e-15) if y[i] == 1.0 else (dh * dh / max(math.exp(-e), 1e-15))
            w = max(w, 1e-12)
        for a in range(k):
            for b in range(k):
                H[a][b] += w * X[i][a] * X[i][b]
    inv = invert_matrix(H)
    se = []
    if inv is not None:
        for j in range(k):
            v = inv[j][j]
            se.append(math.sqrt(v) if v > 0 else float("nan"))
    else:
        se = [float("nan")] * k
    return {"beta": beta, "se": se, "converged": converged}


def fit_logistic_time(X, y, max_iter=60, tol=1e-8):
    """logistic 链接离散时间模型（备用/对比）。"""
    n = len(X)
    k = len(X[0])
    beta = [0.0] * k
    converged = False
    for _ in range(max_iter):
        g = [0.0] * k
        H = [[0.0] * k for _ in range(k)]
        for i in range(n):
            lin = sum(beta[j] * X[i][j] for j in range(k))
            p = logistic_p(lin)
            w = max(p * (1.0 - p), 1e-12)
            for a in range(k):
                g[a] += (y[i] - p) * X[i][a]
                for b in range(k):
                    H[a][b] += w * X[i][a] * X[i][b]
        step = solve_linear(H, g)
        if step is None:
            break
        beta = [beta[j] + step[j] for j in range(k)]
        if max(abs(s) for s in step) < tol:
            converged = True
            break
    return _finalize_fit(X, y, beta, "logit", converged)


# ---------------------------------------------------------------------------
# 留出锁检查
# ---------------------------------------------------------------------------
def load_lock_set(lock_file):
    locked = set()
    if lock_file and Path(lock_file).exists():
        obj = json.loads(Path(lock_file).read_text(encoding="utf-8-sig"))
        entries = obj.get("locked") if isinstance(obj, dict) else obj
        if isinstance(entries, list):
            for x in entries:
                if isinstance(x, dict):
                    cw = x.get("cohort_wave") or x.get("holdout")
                    if cw:
                        locked.add(str(cw).strip().upper())
                elif isinstance(x, str):
                    locked.add(x.strip().upper())
    return locked


def norm_cw(s):
    return str(s or "").strip().upper()


# ---------------------------------------------------------------------------
# 候选过滤与 T0 可行性
# ---------------------------------------------------------------------------
def parse_bool(v):
    if isinstance(v, bool):
        return v
    return str(v).strip().lower() in ("1", "true", "yes", "y", "t")


def numericize(v):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    c = clean_missing(v)
    if c is None:
        return None
    try:
        return float(c)
    except Exception:
        return None


def check_binary_events(rows, col):
    vals = set()
    for r in rows:
        v = clean_missing(r.get(col))
        if v is None:
            continue
        vals.add(v)
    return vals


def t0_feasibility(rows, header, known, cand):
    """返回 dict: ok(bool), reason, N, events, excluded_prevalent, time_reversal, notes"""
    res = {"ok": False, "reason": None, "T0_N": 0, "T0_events": 0,
           "T0_excluded_prevalent": 0, "T0_time_reversal": 0, "notes": []}
    required = [
        ("exposure_col", cand.get("exposure_col")),
        ("outcome_col", cand.get("outcome_col")),
        ("exposure_wave_col", cand.get("exposure_wave_col")),
        ("outcome_wave_col", cand.get("outcome_wave_col")),
        ("baseline_disease_col", cand.get("baseline_disease_col")),
    ]
    header_set = set(header)
    # 字段真实性校验：任何请求列（暴露/结局/波次/基线疾病）必须真实存在于输入表头；
    # 字典核验以“字段是否被声明为真实队列字段”为主要防线，这里仅对表头缺失判定 UNKNOWN_VARIABLE
    # （本地派生变量如 kidney_event 允许存在于表头但未进核心字典）。
    unknown = []
    for role, c in required:
        if not c or not str(c).strip():
            unknown.append({"role": role, "column": c, "reason": "empty"})
            continue
        c = str(c).strip()
        if c not in header_set:
            unknown.append({"role": role, "column": c, "reason": "not_in_header"})
    # 协变量辅助列校验（若存在）
    for c in (cand.get("subgroup_col"), cand.get("alt_outcome_col")):
        if c and str(c).strip() and str(c).strip() not in header_set:
            unknown.append({"role": "aux", "column": c, "reason": "not_in_header"})
    if unknown:
        res["reason"] = "UNKNOWN_VARIABLE"
        res["unknown"] = unknown
        return res

    exp_col = cand["exposure_col"]
    out_col = cand["outcome_col"]
    expw_col = cand["exposure_wave_col"]
    outw_col = cand["outcome_wave_col"]
    base_col = cand["baseline_disease_col"]

    exp_wave_expected = to_int(cand.get("exposure_wave"))
    out_wave_expected = to_int(cand.get("outcome_wave"))

    filt_rows = []
    n_reversal = 0
    n_prevalent = 0
    for r in rows:
        ew = to_int(clean_missing(r.get(expw_col)))
        ow = to_int(clean_missing(r.get(outw_col)))
        if ew is None or ow is None:
            continue
        if ew >= ow:
            n_reversal += 1
            continue
        # 可选：候选指定了波次时只保留匹配记录
        if exp_wave_expected is not None and ew != exp_wave_expected:
            continue
        if out_wave_expected is not None and ow != out_wave_expected:
            continue
        bv = clean_missing(r.get(base_col))
        bvi = to_int(bv) if bv is not None else None
        if bvi == 1:
            n_prevalent += 1
            continue
        exp_v = numericize(r.get(exp_col))
        out_v = clean_missing(r.get(out_col))
        if exp_v is None or out_v is None:
            continue
        out_f = float(out_v) if isinstance(out_v, (int, float)) else None
        if out_f is None:
            continue
        filt_rows.append({"row": r, "exposure": exp_v, "outcome": out_f})

    n = len(filt_rows)
    events = sum(1 for x in filt_rows if x["outcome"] >= 0.5)
    res["T0_N"] = n
    res["T0_events"] = events
    res["T0_excluded_prevalent"] = n_prevalent
    res["T0_time_reversal"] = n_reversal

    if n < 5:
        res["reason"] = "TOO_FEW_SAMPLES"
        return res
    if events == 0 or events == n:
        res["reason"] = "ZERO_EVENT_UNESTIMABLE"
        res["events"] = events
        return res

    # 暴露类别若为二分类，检查各组事件
    exp_vals = {x["exposure"] for x in filt_rows}
    if len(exp_vals) <= 2 and len(exp_vals) == 2:
        low, high = sorted(exp_vals)
        ev_low = sum(1 for x in filt_rows if x["exposure"] == low and x["outcome"] >= 0.5)
        ev_high = sum(1 for x in filt_rows if x["exposure"] == high and x["outcome"] >= 0.5)
        if ev_low == 0 or ev_high == 0:
            res["reason"] = "ZERO_EVENT_UNESTIMABLE"
            res["events"] = {"low": ev_low, "high": ev_high}
            return res

    # 准分离（quasi-separation）检测：连续暴露低值端无事件、高值端事件集中
    # （如单调结局仅出现在暴露>阈值一侧）-> 0 事件比较组，模型不可估计
    srt = sorted(filt_rows, key=lambda x: x["exposure"])
    n = len(srt)
    q = max(n // 4, 1)
    ev_low_q = sum(1 for x in srt[:q] if x["outcome"] >= 0.5)
    ev_high_q = sum(1 for x in srt[-q:] if x["outcome"] >= 0.5)
    if ev_low_q == 0 or ev_high_q == 0:
        res["reason"] = "ZERO_EVENT_UNESTIMABLE"
        res["events"] = {"low_quartile_events": ev_low_q, "high_quartile_events": ev_high_q}
        return res

    res["ok"] = True
    res["_filt"] = filt_rows
    return res


# ---------------------------------------------------------------------------
# T1 主效应 + T2 分层/趋势 + T3 稳健性
# ---------------------------------------------------------------------------
def build_design(filt, cand, header, covariates):
    """构建设计矩阵（标准化暴露 + 协变量）。返回 (X, y, exp_idx, colnames, meta)。"""
    exp_col = cand["exposure_col"]
    out_col = cand["outcome_col"]
    exp_ref = cand.get("exposure_ref")  # 参照水平（二分类或分箱用）

    # 暴露列构建：若二分类且指定 ref，则 high=1, ref=0；否则连续/数值化
    exps = [x["exposure"] for x in filt]
    unique_vals = sorted(set(exps))
    is_binary = len(unique_vals) == 2

    # 连续暴露标准化（非二分类时），二分类保持 0/1
    if is_binary:
        lo, hi = unique_vals
        ref = exp_ref if exp_ref is not None else lo
        ref_f = float(ref)
        other = hi if ref_f == lo else lo
        def exp_feature(v):
            return 1.0 if float(v) != ref_f else 0.0
        exp_name = "{}[{}]".format(exp_col, other)
    else:
        vals = [float(v) for v in exps]
        mean = sum(vals) / len(vals)
        sd = math.sqrt(sum((v - mean) ** 2 for v in vals) / max(len(vals) - 1, 1))
        if sd == 0:
            sd = 1.0
        def exp_feature(v):
            return (float(v) - mean) / sd
        exp_name = exp_col + " (SD)"

    colnames = [exp_name]
    X = []
    y = []
    for x in filt:
        row = [exp_feature(x["exposure"])]
        for cov in covariates:
            cv = numericize(x["row"].get(cov))
            row.append(0.0 if cv is None else cv)
        X.append(row)
        y.append(1.0 if x["outcome"] >= 0.5 else 0.0)

    # 添加协变量列名
    colnames += list(covariates)

    # 补充协变量虚拟变量（性别等若为非数值字符串，简化处理跳过）
    return X, y, colnames, {"is_binary": is_binary, "unique_vals": unique_vals,
                            "exp_name": exp_name}


def pick_covariates(header, rows):
    """自动挑选真实存在的常见基线协变量。"""
    candidates = [
        "age_years", "age", "sex", "gender", "female", "childhood_education_years",
        "education_years", "body_mass_index", "bmi", "smoking_status", "smoke",
    ]
    present = [c for c in candidates if c in header]
    # 避免重复语义
    chosen = []
    for c in present:
        if c in ("age_years", "age") and any(x in chosen for x in ("age_years", "age")):
            continue
        if c in ("body_mass_index", "bmi") and any(x in chosen for x in ("body_mass_index", "bmi")):
            continue
        chosen.append(c)
    return chosen


def run_t1(filt, cand, header, covariates):
    X, y, colnames, meta = build_design(filt, cand, header, covariates)
    fit = fit_logistic_time(X, y) if not X[0] else fit_discrete_time(X, y, link="cloglog")
    beta0 = fit["beta"][0]
    se0 = fit["se"][0]
    if not fit["converged"] or se0 != se0:  # nan
        return {
            "fit_status": "not_converged",
            "effect_hr": None, "ci_low": None, "ci_high": None,
            "p_value": None, "rd_per_100": None,
            "N": len(filt), "events": int(sum(y)),
            "colnames": colnames, "fit": fit,
        }
    # cloglog 离散时间风险模型：HR = exp(beta)
    def _safe_exp(v):
        try:
            return math.exp(v)
        except OverflowError:
            return float("inf")
    hr = _safe_exp(beta0)
    ci_low = _safe_exp(beta0 - 1.96 * se0)
    ci_high = _safe_exp(beta0 + 1.96 * se0)
    z = beta0 / se0 if se0 > 0 else 0.0
    p = two_sided_p(z)

    # 绝对风险差 rd_per_100：预测风险差（反事实对比）
    # p1 = mean over sample of h(x with exp=1); p0 = mean of h(x with exp=0)
    import statistics
    exp_values = [x["exposure"] for x in filt]
    if len(set(exp_values)) == 2 and meta["is_binary"]:
        pass
    # 对每行计算暴露原始特征的线性预测
    lin = []
    for i in range(len(X)):
        lin.append(sum(fit["beta"][j] * X[i][j] for j in range(len(fit["beta"]))))
    # 反事实：将暴露列设为 1 和 0（仅对二分类合理）；连续暴露则用 ±1 SD
    if meta["is_binary"]:
        lin1 = []
        lin0 = []
        for i in range(len(X)):
            base = lin[i] - fit["beta"][0] * X[i][0]
            lin1.append(base + fit["beta"][0] * 1.0)
            lin0.append(base + fit["beta"][0] * 0.0)
    else:
        lin1 = [l + fit["beta"][0] * 1.0 for l in lin]
        lin0 = [l - fit["beta"][0] * 0.0 for l in lin]
        # 连续：比较 +1SD vs 均值
        lin0 = [l - fit["beta"][0] * X[i][0] for i, l in enumerate(lin)]
    p1 = sum(cloglog_p(l) for l in lin1) / len(lin1)
    p0 = sum(cloglog_p(l) for l in lin0) / len(lin0)
    rd_per_100 = (p1 - p0) * 100.0

    return {
        "fit_status": "converged",
        "effect_hr": round(hr, 4),
        "ci_low": round(ci_low, 4),
        "ci_high": round(ci_high, 4),
        "p_value": round(p, 6),
        "rd_per_100": round(rd_per_100, 3),
        "N": len(filt), "events": int(sum(y)),
        "colnames": colnames, "fit": fit,
        "exposure_model": meta,
    }


def run_t2(filt, cand, header, covariates):
    """亚组一致性 + 剂量趋势检验。"""
    res = {"subgroups": [], "trend_p": None, "trend_beta": None, "trend_note": None}
    subgroup_col = cand.get("subgroup_col")
    if subgroup_col and subgroup_col in header:
        vals = {}
        for x in filt:
            v = clean_missing(x["row"].get(subgroup_col))
            if v is None:
                continue
            vals.setdefault(str(v), []).append(x)
        for level in sorted(vals.keys()):
            sub = vals[level]
            ev = sum(1 for x in sub if x["outcome"] >= 0.5)
            if ev == 0 or ev == len(sub):
                res["subgroups"].append({"level": level, "N": len(sub), "events": ev,
                                         "effect_hr": None, "note": "zero_event_subgroup"})
                continue
            t1 = run_t1(sub, cand, header, covariates)
            res["subgroups"].append({
                "level": level, "N": len(sub), "events": ev,
                "effect_hr": t1.get("effect_hr"),
                "p_value": t1.get("p_value"),
                "ci_low": t1.get("ci_low"), "ci_high": t1.get("ci_high"),
                "fit_status": t1.get("fit_status"),
            })
    # 剂量趋势：连续暴露分 3 箱后的 Cuzick 检验（近似单向 Kendall 加权）
    exps = sorted({x["exposure"] for x in filt})
    if len(exps) >= 3:
        # 分 3 箱
        srt = sorted(filt, key=lambda x: x["exposure"])
        n = len(srt)
        bins = [srt[: n // 3], srt[n // 3: 2 * n // 3], srt[2 * n // 3:]]
        # Cuzick 检验统计量：T = sum(l_i * (y_i - ybar))，简化使用三箱得分 0,1,2
        scores = []
        ys = []
        for bi, box in enumerate(bins):
            for x in box:
                scores.append(bi)
                ys.append(1.0 if x["outcome"] >= 0.5 else 0.0)
        m = len(scores)
        ybar = sum(ys) / m
        lbar = sum(scores) / m
        num = sum((scores[i] - lbar) * (ys[i] - ybar) for i in range(m))
        var_y = sum((ys[i] - ybar) ** 2 for i in range(m))
        var_l = sum((scores[i] - lbar) ** 2 for i in range(m))
        if var_l > 0 and var_y > 0:
            stat = num / math.sqrt(var_y * var_l * (m - 1) / max(m - 1, 1) * (1.0 / 1.0))
            # 标准化 z（近似）
            z = num / math.sqrt(var_y * var_l) * math.sqrt(m - 1) / math.sqrt(max(m - 1, 1))
            z = num / math.sqrt(var_y * var_l) if (var_y * var_l) > 0 else 0.0
            # 简单回归斜率
            cov = sum((scores[i] - lbar) * (ys[i] - ybar) for i in range(m))
            slope = cov / var_l if var_l > 0 else 0.0
            res["trend_beta"] = round(slope, 4)
            res["trend_p"] = round(two_sided_p(z), 6)
            res["trend_note"] = "cuzick_3bin"
    return res


def run_t3(filt, cand, header, covariates, primary_hr=None):
    """替代定义稳健性：替代结局或暴露截断值。返回 direction 对比。"""
    res = {"alt_definition": None, "alt_effect_hr": None, "alt_p_value": None,
           "robust_direction": "not_applicable"}
    alt_out = cand.get("alt_outcome_col")
    alt_cut = cand.get("alt_exposure_cutoff")
    if alt_out and alt_out in header:
        # 使用替代结局列重跑 T1
        new_filt = []
        for x in filt:
            v = clean_missing(x["row"].get(alt_out))
            if v is None:
                continue
            try:
                fv = float(v)
            except Exception:
                continue
            new_filt.append({"row": x["row"], "exposure": x["exposure"], "outcome": fv})
        if len(new_filt) >= 5:
            ev = sum(1 for x in new_filt if x["outcome"] >= 0.5)
            if 0 < ev < len(new_filt):
                t1b = run_t1(new_filt, dict(cand, outcome_col=alt_out), header, covariates)
                res["alt_definition"] = "outcome:" + alt_out
                res["alt_effect_hr"] = t1b.get("effect_hr")
                res["alt_p_value"] = t1b.get("p_value")
                res["robust_direction"] = _direction(res["alt_effect_hr"], primary_hr)
            else:
                res["alt_definition"] = "outcome:" + alt_out
                res["robust_direction"] = "zero_event_alt"
    if alt_cut is not None:
        try:
            cut = float(alt_cut)
        except Exception:
            cut = None
        if cut is not None:
            new_filt = []
            for x in filt:
                new_filt.append({"row": x["row"],
                                 "exposure": 1.0 if x["exposure"] >= cut else 0.0,
                                 "outcome": x["outcome"]})
            if len(set(x["exposure"] for x in new_filt)) == 2:
                ev = sum(1 for x in new_filt if x["outcome"] >= 0.5)
                if 0 < ev < len(new_filt):
                    t1c = run_t1(new_filt, dict(cand, exposure_ref=0.0), header, covariates)
                    res["alt_definition"] = "exposure_cutoff:>={}".format(cut)
                    res["alt_effect_hr"] = t1c.get("effect_hr")
                    res["alt_p_value"] = t1c.get("p_value")
                    res["robust_direction"] = _direction(res["alt_effect_hr"], primary_hr)
                else:
                    res["robust_direction"] = "zero_event_alt"
    return res


def _direction(hr, primary_hr=None):
    if hr is None:
        return "not_applicable"
    if primary_hr is None:
        return "same" if hr > 1.0 else ("opposite" if hr < 1.0 else "null")
    same_side = (hr > 1.0 and primary_hr > 1.0) or (hr < 1.0 and primary_hr < 1.0)
    return "same" if same_side else "opposite"


# ---------------------------------------------------------------------------
# BH-FDR
# ---------------------------------------------------------------------------
def benjamini_hochberg(pvals):
    """输入 [p1..pm]（可含 None），返回 [q1..qm]（None 位置保持 None）。
    q_i = min_{j>=i} (p_j * m / j) 截断在 1。
    """
    items = [(i, p) for i, p in enumerate(pvals) if p is not None]
    m = len(items)
    q = [None] * len(pvals)
    if m == 0:
        return q
    items.sort(key=lambda x: x[1])
    raw = []
    for rank, (i, p) in enumerate(items, start=1):
        raw.append((i, p * m / rank))
    # 累积最小值（从大到小）
    min_tail = float("inf")
    for rank in range(m - 1, -1, -1):
        i, r = raw[rank]
        min_tail = min(min_tail, r)
        q[i] = min(min_tail, 1.0)
    return q


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------
def load_candidates(path):
    obj = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if isinstance(obj, dict):
        cands = obj.get("candidates")
    else:
        cands = obj
    if not isinstance(cands, list):
        die("INVALID_CANDIDATES", "--candidates 必须是候选列表或含 candidates 字段的对象")
    return cands


def candidate_holdout_requests(cand):
    req = []
    for k in ("holdout", "cohort_wave", "cohortWave"):
        v = cand.get(k)
        if v:
            req.append(norm_cw(v))
    return req


def main(argv=None):
    p = argparse.ArgumentParser(description="医学老年队列 MVP 分层试跑确定性脚本（T0-T3 + BH-FDR）")
    p.add_argument("--input", required=True)
    p.add_argument("--lock-file", required=True)
    p.add_argument("--cohort-wave", required=True)
    p.add_argument("--candidates", required=True)
    p.add_argument("--out-ledger", required=True)
    p.add_argument("--out-report", required=True)
    p.add_argument("--max-iter", type=int, default=60)
    args = p.parse_args(argv)

    try:
        _run(args)
    except PilotError as e:
        payload = {"error": e.code, "message": e.message, "detail": e.detail}
        sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stdout.flush()
        return 2
    return 0


def _run(args):
    cohort_wave = norm_cw(args.cohort_wave)
    locked = load_lock_set(args.lock_file)

    # 1) 留出集硬锁检查
    if cohort_wave in locked:
        die("HOLDOUT_LOCKED", "当前 cohort-wave 已锁定为留出验证分集: {}".format(cohort_wave),
            {"cohort_wave": cohort_wave, "locked": sorted(locked)})

    candidates = load_candidates(args.candidates)
    for c in candidates:
        for req in candidate_holdout_requests(c):
            if req in locked:
                die("HOLDOUT_LOCKED",
                    "候选 {} 请求了已锁定的留出验证分集: {}".format(c.get("id"), req),
                    {"candidate": c.get("id"), "holdout": req, "locked": sorted(locked)})

    # 2) 读取输入与字典
    header, rows = load_table(args.input)
    known = load_known_variables()
    covariates = pick_covariates(header, rows)

    ledger_entries = []
    for cand in candidates:
        cid = cand.get("id") or cand.get("candidate_id") or "CAND"
        entry = {
            "id": cid,
            "candidate": cand,
            "status": None,
            "stage": None,
            "reason": None,
        }
        # ---- T0 ----
        t0 = t0_feasibility(rows, header, known, cand)
        if not t0["ok"]:
            entry.update({
                "status": "eliminated",
                "stage": "T0",
                "reason": t0["reason"],
                "T0_N": t0["T0_N"],
                "T0_events": t0["T0_events"],
                "T0_excluded_prevalent": t0["T0_excluded_prevalent"],
                "T0_time_reversal": t0["T0_time_reversal"],
                "unknown": t0.get("unknown"),
            })
            ledger_entries.append(entry)
            continue
        filt = t0["_filt"]
        entry.update({
            "T0_N": t0["T0_N"], "T0_events": t0["T0_events"],
            "T0_excluded_prevalent": t0["T0_excluded_prevalent"],
            "T0_time_reversal": t0["T0_time_reversal"],
        })
        # ---- T1 ----
        t1 = run_t1(filt, cand, header, covariates)
        entry.update({
            "stage": "T1",
            "fit_status": t1.get("fit_status"),
            "T1_N": t1.get("N"), "T1_events": t1.get("events"),
            "effect_hr": t1.get("effect_hr"),
            "ci_low": t1.get("ci_low"), "ci_high": t1.get("ci_high"),
            "p_value": t1.get("p_value"),
            "rd_per_100": t1.get("rd_per_100"),
            "model": "discrete_time_cloglog",
            "covariates": covariates,
        })
        # ---- T2 ----
        t2 = run_t2(filt, cand, header, covariates)
        entry["T2"] = t2
        # ---- T3 ----
        t3 = run_t3(filt, cand, header, covariates, primary_hr=t1.get("effect_hr"))
        entry["T3"] = t3
        entry["status"] = "estimated" if t1.get("fit_status") == "converged" else "not_converged"
        ledger_entries.append(entry)

    # 3) BH-FDR 校正：对所有进入 T1 的候选（含 not_converged 的 p 为 None）
    pvals = []
    for e in ledger_entries:
        if e["stage"] in ("T1",) and e.get("status") in ("estimated", "not_converged"):
            pvals.append(e.get("p_value"))
        else:
            pvals.append(None)
    qvals = benjamini_hochberg(pvals)
    for e, q in zip(ledger_entries, qvals):
        e["q_value"] = round(q, 6) if q is not None else None

    ledger = {
        "schema": "mvp-pilot-ledger",
        "version": "1.0.0",
        "generated_at": now_iso(),
        "cohort_wave": cohort_wave,
        "mode": "pilot",
        "lock_file": str(args.lock_file),
        "locked_holdouts": sorted(locked),
        "input_rows": len(rows),
        "covariates": covariates,
        "candidates_total": len(ledger_entries),
        "estimated_total": sum(1 for e in ledger_entries if e.get("status") == "estimated"),
        "eliminated_total": sum(1 for e in ledger_entries if e.get("status") == "eliminated"),
        "negative_retained": True,
        "records": ledger_entries,
    }
    write_json(args.out_ledger, ledger)

    # 4) 六维《选题建议书》
    report = build_report(ledger)
    write_text(args.out_report, report)

    summary = {
        "command": "mvp-pilot",
        "status": "ok",
        "cohort_wave": cohort_wave,
        "candidates_total": ledger["candidates_total"],
        "estimated_total": ledger["estimated_total"],
        "eliminated_total": ledger["eliminated_total"],
        "ledger": str(args.out_ledger),
        "report": str(args.out_report),
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))


# ---------------------------------------------------------------------------
# 六维《选题建议书》
# ---------------------------------------------------------------------------
def build_report(ledger):
    lines = []
    lines.append("# 六维《选题建议书》——医学老年队列 MVP 分层试跑")
    lines.append("")
    lines.append("- 生成时间：{}".format(ledger["generated_at"]))
    lines.append("- 当前分集：{}（pilot 试跑，未触碰已锁定留出验证集）".format(ledger["cohort_wave"]))
    lines.append("- 已锁留出分集：{}".format(", ".join(ledger["locked_holdouts"]) or "（无）"))
    lines.append("- 候选总数：{}（估算 {}，淘汰 {}）".format(
        ledger["candidates_total"], ledger["estimated_total"], ledger["eliminated_total"]))
    lines.append("- 阴性全留痕：所有阴性、不显著、不收敛与 T0 淘汰候选均完整保留于台账 JSON")
    lines.append("")
    lines.append("## 汇总表")
    lines.append("")
    lines.append("| ID | 状态 | 阶段 | 理由 | N | events | effect_hr | 95%CI | p_value | q_value(BH-FDR) | rd_per_100 | T3方向 |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for e in ledger["records"]:
        ci = ""
        if e.get("ci_low") is not None:
            ci = "{:.2f}-{:.2f}".format(e["ci_low"], e["ci_high"])
        t3d = (e.get("T3") or {}).get("robust_direction", "not_applicable")
        lines.append("| {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} |".format(
            e.get("id"), e.get("status"), e.get("stage"), e.get("reason") or "-",
            e.get("T1_N", e.get("T0_N")), e.get("T1_events", e.get("T0_events")),
            e.get("effect_hr", "-"), ci or "-", e.get("p_value", "-"),
            e.get("q_value", "-"), e.get("rd_per_100", "-"), t3d))
    lines.append("")
    lines.append("## 六维评估")
    lines.append("")
    for e in ledger["records"]:
        cand = e.get("candidate") or {}
        lines.append("### {} — {}".format(e.get("id"), cand.get("question") or cand.get("name") or ""))
        lines.append("")
        lines.append("1. **临床价值**：{}".format(cand.get("clinical_value") or "（待补充：见 idea 对象 clinical_public_health_value）"))
        lines.append("2. **文献新颖性**：{}".format(cand.get("novelty") or "（待补充：与 PECO 近邻文献空白对比）"))
        lines.append("3. **数据可行性**：T0 N={}，events={}；T0 剔除基线现患 {}、时间倒置 {}；状态 {}（{}）".format(
            e.get("T0_N"), e.get("T0_events"), e.get("T0_excluded_prevalent", 0),
            e.get("T0_time_reversal", 0), e.get("status"), e.get("reason") or e.get("fit_status")))
        lines.append("4. **效应方向稳定性**：T1 effect_hr={}；T3 替代定义方向={}（{}）；T2 亚组数={}".format(
            e.get("effect_hr"), (e.get("T3") or {}).get("robust_direction", "not_applicable"),
            (e.get("T3") or {}).get("alt_definition", "无"),
            len(((e.get("T2") or {}).get("subgroups") or []))))
        lines.append("5. **统计稳健性**：p_value={}，BH-FDR q_value={}，95%CI={}-{}，rd_per_100={}".format(
            e.get("p_value"), e.get("q_value"), e.get("ci_low"), e.get("ci_high"), e.get("rd_per_100")))
        lines.append("6. **偏倚风险**：{}".format(cand.get("expected_bias") or "（待补充：选择/失访/缺失/未测混杂评估）"))
        lines.append("")
    lines.append("## 需人工拍板事项")
    lines.append("")
    lines.append("- [ ] 是否将候选推进到正式确认性实验（需冻结 SAP 并解锁留出验证集流程）")
    lines.append("- [ ] 确认统计分析计划 SAP：暴露/结局主定义与敏感性定义、调整集、样本量口径")
    lines.append("- [ ] 确认已锁定留出验证集（{}）的解锁与使用时机".format(
        ", ".join(ledger["locked_holdouts"]) or "（当前无）"))
    lines.append("- [ ] 确认进入交付前由 `medical-auditor` 独立复算通过")
    lines.append("")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    sys.exit(main())
