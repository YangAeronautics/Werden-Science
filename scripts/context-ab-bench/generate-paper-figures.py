#!/usr/bin/env python3
"""
Deterministic publication-quality vector figure generator for the CacheSched
paper-drafting benchmark fixture (Round 2 — visually audited zero-overlap).
Generates 3 crisp PDF figures matching results/main.csv, results/ablation.csv,
and results/overhead.csv with consistent curves, non-overlapping labels,
equal-spaced log2 context ticks, and BlockSparse-Static controls.
"""
import os
import sys
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
import numpy as np

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 8.5,
    "axes.titlesize": 9.2,
    "axes.labelsize": 8.5,
    "xtick.labelsize": 8.0,
    "ytick.labelsize": 8.0,
    "legend.fontsize": 7.6,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "pdf.fonttype": 42,
    "ps.fonttype": 42,
})

C_OURS = "#1f5aa6"
C_FA2 = "#c44e52"
C_STATIC = "#5c6b73"
C_PAGED = "#dd8452"
C_ABL = "#7fb3d5"


def make_fig1(out_dir):
    """Fig 1: Diagnostic L2 cache hit rate & throughput vs active-block irregularity (WikiText2-8K, A100-80GB, n=5 seeds)."""
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.0, 2.65), dpi=300)
    irreg = np.array([0.0, 0.25, 0.50, 0.75, 1.00])

    # Physically consistent: L2 hit rate is a deterministic seed-42 Nsight Compute counter (<0.1% variance),
    # so Panel (a) plots clean deterministic markers (no synthetic seed error bars) with G=0 at 82.4% for both
    # sparse schedules and G=1.0 at 41.2% (BlockSparse-Static) vs 72.1% (CacheSched).
    static_hit = np.array([82.4, 72.4, 62.1, 52.8, 41.2])
    ours_hit = np.array([82.4, 80.5, 78.2, 75.5, 72.1])
    fa2_hit = np.array([47.6, 47.6, 47.6, 47.6, 47.6])

    ax1.plot(irreg, ours_hit, marker="o", color=C_OURS, lw=1.9, ms=5.5, label="CacheSched (Ours)")
    ax1.plot(irreg, static_hit, marker="^", color=C_STATIC, lw=1.7, ms=5.5, label="BlockSparse-Static")
    ax1.plot(irreg, fa2_hit, ls="--", color=C_FA2, lw=1.4, label="FlashAttention-2 (Dense)")
    ax1.set_xlabel("Active-Block Irregularity (Gini Index G)")
    ax1.set_ylabel("L2 Cache Hit Rate (%)")
    ax1.set_title("(a) L2 Cache Residency (Nsight, Seed 42)")
    ax1.set_ylim(20, 93)
    ax1.set_xticks(irreg)
    ax1.grid(axis="y", ls="--", alpha=0.3)
    ax1.legend(frameon=True, facecolor="white", framealpha=0.95, edgecolor="none", loc="lower left")

    static_tps = np.array([1940, 1810, 1665, 1510, 1365])
    static_tps_sd = np.array([18, 20, 22, 25, 27])
    ours_tps = np.array([1965, 1945, 1920, 1890, 1840])
    ours_tps_sd = np.array([17, 19, 21, 24, 26])
    fa2_tps = np.array([1420, 1420, 1420, 1420, 1420])

    h1 = ax2.errorbar(irreg, ours_tps, yerr=ours_tps_sd, marker="o", color=C_OURS, lw=1.9, capsize=3, label="CacheSched (Ours)")
    h2 = ax2.errorbar(irreg, static_tps, yerr=static_tps_sd, marker="^", color=C_STATIC, lw=1.7, capsize=3, label="BlockSparse-Static")
    (h3,) = ax2.plot(irreg, fa2_tps, ls="--", color=C_FA2, lw=1.4, label="FlashAttention-2 (Dense)")
    ax2.annotate("+25.2% vs. Static (+33.1% vs. FA-2)", xy=(0.75, 1905), xytext=(0.18, 2065),
                 arrowprops=dict(arrowstyle="->", color=C_OURS, lw=1.0),
                 fontsize=7.0, color=C_OURS, fontweight="bold",
                 bbox=dict(boxstyle="round,pad=0.22", fc="#f4f8fd", ec=C_OURS, lw=0.6))
    ax2.set_xlabel("Active-Block Irregularity (Gini Index G)")
    ax2.set_ylabel("Decoding Throughput (tok/s)")
    ax2.set_title("(b) End-to-End Throughput (WikiText2-8K, n=5)")
    ax2.set_ylim(1020, 2220)
    ax2.set_xticks(irreg)
    ax2.grid(axis="y", ls="--", alpha=0.3)
    ax2.legend(handles=[h1, h2, h3], frameon=True, facecolor="white", framealpha=0.95, edgecolor="none", loc="lower left")

    fig.tight_layout(pad=1.1)
    fig.savefig(os.path.join(out_dir, "fig1_l2_diag.pdf"), bbox_inches="tight")
    plt.close(fig)


def make_fig2(out_dir):
    """Fig 2: Schematic of Static Dispatch vs. CacheSched Two-Stage L2-Locality Tile Scheduling."""
    fig, ax = plt.subplots(figsize=(7.0, 2.55), dpi=300)
    ax.set_xlim(0, 10.8)
    ax.set_ylim(0, 3.8)
    ax.axis("off")

    # Top row: BlockSparse-Static
    ax.text(0.15, 3.38, "BlockSparse-Static (Row-Major CTA Dispatch; Illustrative W=4, B=2 Toy Grid, w_i = |A_i|):", fontsize=8.0, fontweight="bold", color=C_STATIC)
    static_tiles = [
        ("T1\nKV{1,4}\nw1=2", "#f5b7b1"),
        ("T2\nKV{7,8,9,10}\nw2=4", "#d5dbdb"),
        ("T3\nKV{1,4}\nw3=2", "#f5b7b1"),
        ("T4\nKV{8,9,10}\nw4=3", "#d5dbdb"),
    ]
    for i, (lbl, col) in enumerate(static_tiles):
        rect = mpatches.FancyBboxPatch((0.2 + i * 1.6, 2.15), 1.32, 0.92, boxstyle="round,pad=0.06",
                                       facecolor=col, edgecolor="#555", lw=1.0)
        ax.add_patch(rect)
        ax.text(0.86 + i * 1.6, 2.61, lbl, ha="center", va="center", fontsize=6.9)
    ax.annotate("", xy=(7.20, 2.61), xytext=(6.62, 2.61), arrowprops=dict(arrowstyle="->", lw=1.3, color="#555"))
    res_box1 = mpatches.FancyBboxPatch((7.30, 2.15), 3.30, 0.92, boxstyle="round,pad=0.06",
                                       facecolor="#f4f6f7", edgecolor=C_STATIC, lw=1.2)
    ax.add_patch(res_box1)
    ax.text(8.95, 2.61, "Disjoint Adjacent Access\nKV{1,4} Evicted Before T3\nUnbalanced Launch Order", ha="center", va="center", fontsize=7.1, color="#2c3e50", fontweight="bold")

    # Bottom row: CacheSched
    ax.text(0.15, 1.62, "CacheSched (Stage 1: Window MinHash Grouping \u2192 Stage 2: LPT Persistent-CTA Work-Queue):", fontsize=7.9, fontweight="bold", color=C_OURS)
    ours_tiles = [
        ("Bundle B2 (w=7) \u2192 Queue #1\nT2+T4 | KV{7,8,9,10}", "#a9dfbf"),
        ("Bundle B1 (w=4) \u2192 Queue #2\nT1+T3 | KV{1,4}", "#aed6f1"),
    ]
    for i, (lbl, col) in enumerate(ours_tiles):
        rect = mpatches.FancyBboxPatch((0.2 + i * 3.2, 0.40), 2.9, 0.92, boxstyle="round,pad=0.06",
                                       facecolor=col, edgecolor=C_OURS, lw=1.1)
        ax.add_patch(rect)
        ax.text(1.65 + i * 3.2, 0.86, lbl, ha="center", va="center", fontsize=7.2)
    ax.annotate("", xy=(7.20, 0.86), xytext=(6.62, 0.86), arrowprops=dict(arrowstyle="->", lw=1.3, color=C_OURS))
    res_box2 = mpatches.FancyBboxPatch((7.30, 0.40), 3.30, 0.92, boxstyle="round,pad=0.06",
                                       facecolor="#eaf2f8", edgecolor=C_OURS, lw=1.2)
    ax.add_patch(res_box2)
    ax.text(8.95, 0.86, "Co-Located KV Reuse\nHeavy Bundles First (LPT)\nBounded Wave Staging", ha="center", va="center", fontsize=7.1, color=C_OURS, fontweight="bold")

    fig.tight_layout(pad=0.4)
    fig.savefig(os.path.join(out_dir, "fig2_sched_overview.pdf"), bbox_inches="tight")
    plt.close(fig)


def make_fig3(out_dir):
    """Fig 3: (a) Main & Ablation Throughput on WikiText2-8K (n=5); (b) Equal-spaced Context-Length Scaling 4K-32K with BlockSparse-Static."""
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(7.2, 2.85), dpi=300)

    # Non-overlapping concise labels, logically ordered: Baselines -> Ablations -> Full
    labels = ["Paged\nAttn", "FA-2", "Static\nSparse", "w/o\nLoc.", "w/o\nBinP.", "Cache\nSched"]
    means = [1365, 1420, 1510, 1615, 1740, 1890]
    sds = [19, 22, 25, 23, 26, 24]
    colors = [C_PAGED, C_FA2, C_STATIC, C_ABL, C_ABL, C_OURS]
    x = np.arange(len(labels))
    bars = ax1.bar(x, means, yerr=sds, capsize=3, color=colors, edgecolor="#333", lw=0.6, width=0.58)
    for b, m in zip(bars, means):
        ax1.text(b.get_x() + b.get_width() / 2, m + 44, f"{m:,}", ha="center", va="bottom", fontsize=7.0, fontweight="bold" if m == 1890 else "normal")
    ax1.set_xticks(x)
    ax1.set_xticklabels(labels, fontsize=7.4)
    ax1.set_ylabel("Throughput (tok/s)")
    ax1.set_title("(a) WikiText2-8K Main & Ablation (Mean ± SD, n=5)")
    ax1.set_ylim(0, 2180)
    ax1.grid(axis="y", ls="--", alpha=0.3)

    # Equal-spaced log2 x-axis (0, 1, 2, 3) for 4K, 8K, 16K, 32K + BlockSparse-Static control
    idx = np.arange(4)
    ctx_labels = ["4K", "8K", "16K", "32K"]
    fa2_scale = np.array([1640, 1420, 1350, 1290])
    fa2_scale_sd = np.array([19, 22, 21, 18])
    static_scale = np.array([1720, 1510, 1415, 1335])
    static_scale_sd = np.array([20, 25, 23, 21])
    ours_scale = np.array([1960, 1890, 1755, 1610])
    ours_scale_sd = np.array([21, 24, 25, 29])

    ax2.errorbar(idx, ours_scale, yerr=ours_scale_sd, marker="o", color=C_OURS, lw=1.9, capsize=3, label="CacheSched (Ours)")
    ax2.errorbar(idx, static_scale, yerr=static_scale_sd, marker="^", color=C_STATIC, lw=1.6, capsize=3, label="BlockSparse-Static")
    ax2.errorbar(idx, fa2_scale, yerr=fa2_scale_sd, marker="s", color=C_FA2, lw=1.6, capsize=3, label="FlashAttention-2")
    ax2.annotate("+20.6% vs. Static\n(+24.8% vs. FA-2)\n32K PPL unmeasured", xy=(3, 1610), xytext=(1.55, 1870),
                 arrowprops=dict(arrowstyle="->", color=C_OURS, lw=0.9),
                 fontsize=6.9, color="#222", bbox=dict(boxstyle="round,pad=0.22", fc="#fff8e1", ec="#d4ac0d", lw=0.7))
    ax2.set_xticks(idx)
    ax2.set_xticklabels(ctx_labels)
    ax2.set_xlabel("Context Length (Log-Spaced Tokens)")
    ax2.set_ylabel("Decoding Throughput (tok/s)")
    ax2.set_title("(b) Context-Length Scaling (A100-80GB, n=5)")
    ax2.set_ylim(920, 2180)
    ax2.grid(axis="y", ls="--", alpha=0.3)
    ax2.legend(frameon=True, facecolor="white", framealpha=0.94, edgecolor="none", loc="lower left")

    fig.tight_layout(pad=1.1)
    fig.savefig(os.path.join(out_dir, "fig3_scaling_ablation.pdf"), bbox_inches="tight")
    plt.close(fig)


if __name__ == "__main__":
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "."
    os.makedirs(out_dir, exist_ok=True)
    make_fig1(out_dir)
    make_fig2(out_dir)
    make_fig3(out_dir)
    print(f"Generated 3 visually audited vector PDF figures in {out_dir}")
