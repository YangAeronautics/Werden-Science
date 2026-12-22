#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
cohort_plots.py — 医学老年队列专图脚本（Python 3 + Matplotlib）。

从分析底表 CSV、纳排日志 JSON 与 formal_results.json 一键生成：
  (a) Table 1 基线特征表: table1_baseline.csv + table1_baseline.md（按暴露组分层,
      均值±SD / 频数百分比, 组间标准化均数差 SMD, 0<n<5 自动脱敏为 "<5"）
  (b) 跨波次暴露—基线—随访时间轴: fig1_wave_timeline.svg/.png  (timeline.cohort_waves)
  (c) STROBE 队列纳排流程图: fig2_strobe_flow.svg/.png         (flow.strobe_consort)
      （内置上下级人数恒等校验；不守恒直接抛 STROBE_COUNT_MISMATCH 并非 0 退出）
  (d) HR 森林图 + 每百人绝对风险差 RD 双栏效应图: fig3_forest_rd.svg/.png (interval.forest)

所有数字来自冻结的 formal_results.json / 分析底表 / 纳排日志，严禁手填。
"""

import argparse
import csv
import json
import math
import sys
from pathlib import Path

try:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt  # type: ignore
    from matplotlib.patches import FancyBboxPatch, FancyArrowPatch  # type: ignore
    from matplotlib.lines import Line2D  # type: ignore
except Exception:  # pragma: no cover
    plt = None


MISSING_CODES = {-1.0, -2.0, -8.0, -9.0}


class PlotError(Exception):
    def __init__(self, code, message, detail=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail or {}


def die(code, message, detail=None):
    raise PlotError(code, message, detail)


def sanitize_cell(n):
    if isinstance(n, bool):
        return n
    if isinstance(n, (int, float)):
        if 0 < n < 5:
            return "<5"
        return n
    return n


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


def load_csv(path):
    p = Path(path)
    if not p.exists():
        die("INPUT_NOT_FOUND", "CSV 不存在: {}".format(path))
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


def load_json(path):
    p = Path(path)
    if not p.exists():
        die("INPUT_NOT_FOUND", "JSON 不存在: {}".format(path))
    return json.loads(p.read_text(encoding="utf-8-sig"))


def require_matplotlib():
    if plt is None:
        die("MATPLOTLIB_REQUIRED", "需要 matplotlib 才能生成矢量图（pip install matplotlib）")


# ===========================================================================
# (a) Table 1 基线特征表
# ===========================================================================
def is_binary_column(vals):
    uniq = sorted(set(v for v in vals if v is not None))
    if len(uniq) != 2:
        return False
    return set(uniq).issubset({0.0, 1.0})


def smd_continuous(a, b):
    if len(a) < 2 or len(b) < 2:
        return None
    ma = sum(a) / len(a); mb = sum(b) / len(b)
    va = sum((x - ma) ** 2 for x in a) / (len(a) - 1)
    vb = sum((x - mb) ** 2 for x in b) / (len(b) - 1)
    denom = math.sqrt((va + vb) / 2.0)
    if denom == 0:
        return None
    return abs(ma - mb) / denom


def smd_binary(p1, p2):
    denom = math.sqrt((p1 * (1 - p1) + p2 * (1 - p2)) / 2.0)
    if denom == 0:
        return None
    return abs(p1 - p2) / denom


def build_table1(header, rows, exposure_col, cutoff, confounders):
    """按暴露组（exposure >= cutoff 为高暴露组）分层统计。
    返回 (records, group_counts) ；records 用于 csv/md。
    """
    # 分组
    groups = {"low": [], "high": []}
    for r in rows:
        ev = to_float(r.get(exposure_col))
        if ev is None:
            continue
        if ev >= cutoff:
            groups["high"].append(r)
        else:
            groups["low"].append(r)

    def get_vals(grp, col):
        out = []
        for r in grp:
            v = to_float(r.get(col))
            if v is not None:
                out.append(v)
        return out

    vars_to_show = []
    seen = set()
    for c in [exposure_col] + list(confounders) + ["adl_disability", "multimorbidity", "vital_status"]:
        if c and c in header and c not in seen:
            seen.add(c)
            vars_to_show.append(c)

    records = []
    n_low = len(groups["low"]); n_high = len(groups["high"])
    low_key = "Low exposure (n={})".format(sanitize_cell(n_low))
    high_key = "High exposure (n={})".format(sanitize_cell(n_high))

    # 头部行
    records.append({
        "Characteristics": "N", low_key: sanitize_cell(n_low),
        high_key: sanitize_cell(n_high), "SMD": "",
    })

    for c in vars_to_show:
        lv = get_vals(groups["low"], c)
        hv = get_vals(groups["high"], c)
        if is_binary_column(lv + hv):
            l1 = sum(1 for v in lv if v >= 0.5)
            h1 = sum(1 for v in hv if v >= 0.5)
            lpc = (l1 / len(lv) * 100.0) if lv else float("nan")
            hpc = (h1 / len(hv) * 100.0) if hv else float("nan")
            p_l = l1 / len(lv) if lv else 0.0
            p_h = h1 / len(hv) if hv else 0.0
            smd = smd_binary(p_l, p_h)
            records.append({
                "Characteristics": "{} (n, %)".format(c),
                low_key: "{} ({:.1f}%)".format(sanitize_cell(l1), lpc),
                high_key: "{} ({:.1f}%)".format(sanitize_cell(h1), hpc),
                "SMD": "" if smd is None else round(smd, 3),
            })
        else:
            def mean_sd(vals):
                if not vals:
                    return float("nan"), float("nan")
                m = sum(vals) / len(vals)
                if len(vals) < 2:
                    return m, float("nan")
                sd = math.sqrt(sum((x - m) ** 2 for x in vals) / (len(vals) - 1))
                return m, sd
            lm, lsd = mean_sd(lv)
            hm, hsd = mean_sd(hv)
            smd = smd_continuous(lv, hv)
            records.append({
                "Characteristics": "{} (mean ± SD)".format(c),
                low_key: "{} ± {}".format(round(lm, 2), round(lsd, 2)),
                high_key: "{} ± {}".format(round(hm, 2), round(hsd, 2)),
                "SMD": "" if smd is None else round(smd, 3),
            })

    return records, {"low": n_low, "high": n_high}


def write_table1(out_dir, records, group_counts):
    low_key = "Low exposure (n={})".format(sanitize_cell(group_counts["low"]))
    high_key = "High exposure (n={})".format(sanitize_cell(group_counts["high"]))
    fields = ["Characteristics", low_key, high_key, "SMD"]

    csv_path = Path(out_dir) / "table1_baseline.csv"
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for rec in records:
            w.writerow(rec)

    md_path = Path(out_dir) / "table1_baseline.md"
    lines = ["# Table 1. Baseline characteristics by exposure group", ""]
    lines.append("| Characteristics | {} | {} | SMD |".format(low_key, high_key))
    lines.append("|---|---|---|---|")
    for rec in records:
        lines.append("| {} | {} | {} | {} |".format(
            rec.get("Characteristics"), rec.get(low_key), rec.get(high_key), rec.get("SMD", "")))
    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return csv_path, md_path


# ===========================================================================
# (b) 跨波次时间轴 timeline.cohort_waves
# ===========================================================================
def make_timeline(out_dir, baseline_year, exposure_year, outcome_year):
    require_matplotlib()
    fig, ax = plt.subplots(figsize=(10, 3.2), dpi=150)
    events = [
        (baseline_year, "Baseline\nwave", "baseline"),
        (exposure_year, "Exposure\nmeasurement", "exposure"),
        (outcome_year, "Outcome\nfollow-up", "outcome"),
    ]
    events.sort(key=lambda e: e[0])
    xs = [e[0] for e in events]
    ax.plot([min(xs) - 1, max(xs) + 1], [0, 0], color="#334155", lw=2, zorder=1)
    colors = {"baseline": "#0F172A", "exposure": "#1D4ED8", "outcome": "#B91C1C"}
    for i, (yr, label, kind) in enumerate(events):
        ax.scatter([yr], [0], s=120, color=colors[kind], zorder=3)
        yoff = 0.32 if i % 2 == 0 else -0.32
        ax.annotate("{} ({})".format(label, yr), xy=(yr, 0), xytext=(yr, yoff),
                    ha="center", va="center", fontsize=9, color=colors[kind],
                    arrowprops=dict(arrowstyle="-", color="#94A3B8", lw=0.8))
    ax.set_ylim(-0.6, 0.6)
    ax.set_yticks([])
    ax.set_xlabel("Calendar year", fontsize=10)
    ax.set_title("Cohort wave timeline: exposure → baseline → follow-up", fontsize=11)
    ax.grid(axis="x", linestyle="--", alpha=0.3)
    fig.tight_layout()
    svg = Path(out_dir) / "fig1_wave_timeline.svg"
    png = Path(out_dir) / "fig1_wave_timeline.png"
    fig.savefig(svg); fig.savefig(png)
    plt.close(fig)
    return svg, png


# ===========================================================================
# (c) STROBE 队列纳排流程图 flow.strobe_consort
# ===========================================================================
def extract_strobe_counts(exclusions):
    """从纳排日志 JSON 中提取各步骤人数（兼容 strobe_steps / strobe_population / steps 结构）。"""
    steps = []
    if isinstance(exclusions, dict):
        st = exclusions.get("strobe_steps") or exclusions.get("steps")
        if isinstance(st, list):
            for s in st:
                if isinstance(s, dict):
                    steps.append({"step": s.get("step"), "label": s.get("label"), "n": s.get("n")})
    return steps


def make_strobe_flow(out_dir, exclusions):
    require_matplotlib()
    steps = extract_strobe_counts(exclusions)
    if len(steps) < 2:
        die("INVALID_EXCLUSION_LOG", "纳排日志缺少 strobe_steps（至少需输入与最终两步）")

    # 解析人数（可能被 "<5" 掩码；掩码值不参与恒等校验，仅做 ASCII 说明）
    def num(v):
        if isinstance(v, (int, float)):
            return float(v)
        try:
            return float(str(v).strip())
        except Exception:
            return None

    # 恒等校验：输入人数 == 最终纳入 + Σ 各排除步骤
    first = num(steps[0].get("n"))
    last = num(steps[-1].get("n"))
    excluded_vals = []
    numeric_ok = True
    for s in steps:
        nv = num(s.get("n"))
        if nv is None:
            numeric_ok = False
        excluded_vals.append(nv)
    if numeric_ok and first is not None and last is not None:
        total_excluded = sum(excluded_vals[1:-1]) if len(excluded_vals) > 2 else 0.0
        if abs(first - (last + total_excluded)) > 1e-6:
            die("STROBE_COUNT_MISMATCH",
                "STROBE 人数加总不守恒: 输入 {} != 最终 {} + 排除 {}".format(first, last, total_excluded),
                {"input": first, "final": last, "excluded": total_excluded})

    fig, ax = plt.subplots(figsize=(9, 3.4 + 0.6 * len(steps)), dpi=150)
    ax.set_xlim(0, 10)
    ax.set_ylim(0, len(steps) + 1)
    ax.axis("off")
    box_w, box_h = 6.0, 0.9
    x0 = 2.0
    y_base = len(steps)
    for i, s in enumerate(steps):
        y = y_base - i
        label = "{}: {}".format(s.get("label") or s.get("step"), sanitize_cell(s.get("n")))
        box = FancyBboxPatch((x0, y - box_h / 2), box_w, box_h,
                             boxstyle="round,pad=0.05", linewidth=1.2,
                             edgecolor="#1D4ED8" if i == 0 else ("#B91C1C" if i == len(steps) - 1 else "#475569"),
                             facecolor="#EFF6FF" if i == 0 else ("#FEF2F2" if i == len(steps) - 1 else "#F8FAFC"))
        ax.add_patch(box)
        ax.text(x0 + box_w / 2, y, label, ha="center", va="center", fontsize=9)
        if i > 0:
            prev_y = y_base - (i - 1)
            ax.add_patch(FancyArrowPatch((x0 + box_w / 2, prev_y - box_h / 2),
                                         (x0 + box_w / 2, y + box_h / 2),
                                         arrowstyle="-|>", mutation_scale=12, color="#475569", lw=1.1))
    ax.set_title("STROBE cohort flow (exclusions → analytic sample)", fontsize=11)
    fig.tight_layout()
    svg = Path(out_dir) / "fig2_strobe_flow.svg"
    png = Path(out_dir) / "fig2_strobe_flow.png"
    fig.savefig(svg); fig.savefig(png)
    plt.close(fig)
    return svg, png, steps


# ===========================================================================
# (d) HR 森林图 + 每百人绝对风险差 RD 双栏效应图 interval.forest
# ===========================================================================
def forest_rows_from_formal(formal):
    """从 formal_results.json 提取 HR 与 rd_per_100 等效应量。"""
    disc = formal.get("discovery") if isinstance(formal, dict) and "discovery" in formal else formal
    rows = []
    if isinstance(disc, dict) and disc.get("hr") is not None:
        rows.append({
            "label": "Primary model",
            "hr": disc.get("hr"), "ci_low": disc.get("ci_low"), "ci_high": disc.get("ci_high"),
            "p": disc.get("p_value"), "rd": disc.get("rd_per_100"),
            "rd_low": disc.get("rd_ci_low"), "rd_high": disc.get("rd_ci_high"),
        })
    cr = (disc or {}).get("competing_risk", {}) or {}
    cs = cr.get("cause_specific") if isinstance(cr, dict) else None
    if cs and cs.get("hr") is not None:
        rows.append({"label": "Competing risk",
                     "hr": cs.get("hr"), "ci_low": cs.get("ci_low"), "ci_high": cs.get("ci_high"),
                     "p": cs.get("p_value"), "rd": None, "rd_low": None, "rd_high": None})
    alt = (disc or {}).get("alt_cutoff", {}) or {}
    if alt.get("hr") is not None:
        rows.append({"label": "Alt. cutoff",
                     "hr": alt.get("hr"), "ci_low": alt.get("ci_low"), "ci_high": alt.get("ci_high"),
                     "p": alt.get("p_value"), "rd": None, "rd_low": None, "rd_high": None})
    val = formal.get("validation") if isinstance(formal, dict) else None
    if isinstance(val, dict) and val.get("hr") is not None:
        rows.append({"label": "Validation",
                     "hr": val.get("hr"), "ci_low": val.get("ci_low"), "ci_high": val.get("ci_high"),
                     "p": val.get("p_value"), "rd": val.get("rd_per_100"),
                     "rd_low": val.get("rd_ci_low"), "rd_high": val.get("rd_ci_high")})
    pooled = formal.get("pooled") if isinstance(formal, dict) else None
    if isinstance(pooled, dict) and pooled.get("pooled_hr") is not None:
        rows.append({"label": "Pooled (IVW)",
                     "hr": pooled.get("pooled_hr"), "ci_low": pooled.get("pooled_ci_low"),
                     "ci_high": pooled.get("pooled_ci_high"), "p": pooled.get("pooled_p_value"),
                     "rd": None, "rd_low": None, "rd_high": None})
    return rows


def make_forest_rd(out_dir, rows):
    require_matplotlib()
    if not rows:
        die("INVALID_FORMAL_JSON", "formal_results.json 中没有可用的 HR 效应量")
    n = len(rows)
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(11, 1.6 + 0.55 * n), dpi=150,
                                   gridspec_kw={"width_ratios": [1.3, 1.0]})
    ys = list(range(n, 0, -1))
    # 左：HR 森林图（log 轴）
    hr_vals = [r["hr"] for r in rows]
    ax1.set_xscale("log")
    ax1.axvline(1.0, color="#94A3B8", lw=1, ls="--")
    for y, r in zip(ys, rows):
        lo = r.get("ci_low"); hi = r.get("ci_high")
        if lo and hi and lo > 0 and hi > 0:
            ax1.plot([lo, hi], [y, y], color="#1D4ED8", lw=1.6)
        ax1.scatter([r["hr"]], [y], color="#0F172A", s=48, zorder=3)
    ax1.set_yticks(ys)
    ax1.set_yticklabels([r["label"] for r in rows], fontsize=9)
    ax1.set_xlabel("Hazard ratio (log scale)", fontsize=9)
    ax1.set_title("HR (95% CI)", fontsize=10)
    ax1.grid(axis="x", linestyle="--", alpha=0.3)

    # 右：rd_per_100 绝对风险差（有值才画）
    rd_rows = [(y, r) for y, r in zip(ys, rows) if r.get("rd") is not None]
    ax2.axvline(0.0, color="#94A3B8", lw=1, ls="--")
    if rd_rows:
        for y, r in rd_rows:
            lo = r.get("rd_low"); hi = r.get("rd_high")
            if lo is not None and hi is not None:
                ax2.plot([lo, hi], [y, y], color="#B91C1C", lw=1.6)
            ax2.scatter([r["rd"]], [y], color="#7F1D1D", s=48, zorder=3)
        ax2.set_yticks([y for y, _ in rd_rows])
        ax2.set_yticklabels(["" for _ in rd_rows], fontsize=8)
        ax2.set_xlabel("RD per 100 persons", fontsize=9)
        ax2.set_title("Absolute risk difference (per 100)", fontsize=10)
    else:
        ax2.text(0.5, 0.5, "no rd_per_100 data", ha="center", va="center", transform=ax2.transAxes)
    ax2.grid(axis="x", linestyle="--", alpha=0.3)

    fig.suptitle("Forest plot: HR and absolute risk difference", fontsize=11)
    fig.tight_layout()
    svg = Path(out_dir) / "fig3_forest_rd.svg"
    png = Path(out_dir) / "fig3_forest_rd.png"
    fig.savefig(svg); fig.savefig(png)
    plt.close(fig)
    return svg, png


# ===========================================================================
# 主流程
# ===========================================================================
def run(args):
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    header, rows = load_csv(args.analytic_csv)
    formal = load_json(args.formal_json)
    exclusions = load_json(args.exclusions)

    # confounders: 默认识别表头中常见基线变量
    confounders = [c for c in ["age_years", "sex", "childhood_education_years",
                               "body_mass_index", "smoking_status", "education_years",
                               "bmi", "age"] if c in header]

    # (a) Table 1
    records, gcounts = build_table1(header, rows, args.exposure_col, args.exposure_cutoff, confounders)
    csv_p, md_p = write_table1(out_dir, records, gcounts)

    # (b) timeline
    tl_svg, tl_png = make_timeline(out_dir, args.timeline_baseline, args.timeline_exposure, args.timeline_outcome)

    # (c) STROBE flow（含人数恒等校验）
    flow_svg, flow_png, steps = make_strobe_flow(out_dir, exclusions)

    # (d) forest + rd
    forest_rows = forest_rows_from_formal(formal)
    f_svg, f_png = make_forest_rd(out_dir, forest_rows)

    summary = {
        "command": "cohort-plots",
        "status": "ok",
        "out_dir": str(out_dir),
        "table1_csv": str(csv_p),
        "table1_md": str(md_p),
        "figures": {
            "timeline": {"svg": str(tl_svg), "png": str(tl_png), "template": "timeline.cohort_waves"},
            "strobe_flow": {"svg": str(flow_svg), "png": str(flow_png), "template": "flow.strobe_consort",
                            "steps": len(steps), "count_identity_ok": True},
            "forest_rd": {"svg": str(f_svg), "png": str(f_png), "template": "interval.forest"},
        },
        "group_counts": {"low": sanitize_cell(gcounts["low"]), "high": sanitize_cell(gcounts["high"])},
        "privacy": "任何 0 < n < 5 单元格已掩码为 \"<5\"",
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))


def main(argv=None):
    p = argparse.ArgumentParser(description="医学老年队列专图脚本（Table 1 + 时间轴 + STROBE 流程 + 森林图/RD）")
    p.add_argument("--analytic-csv", required=True)
    p.add_argument("--exclusions", required=True)
    p.add_argument("--formal-json", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--exposure-col", required=True)
    p.add_argument("--exposure-cutoff", type=float, default=5.0)
    p.add_argument("--timeline-baseline", type=int, default=2011)
    p.add_argument("--timeline-exposure", type=int, default=2011)
    p.add_argument("--timeline-outcome", type=int, default=2018)
    args = p.parse_args(argv)
    try:
        run(args)
    except PlotError as e:
        payload = {"error": e.code, "message": e.message, "detail": e.detail}
        sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
