# README visual assets

- `logo-light.svg` / `logo-dark.svg` — **official Werden Science horizontal logo** (new icon + single-line `Werden Science` wordmark; light / dark theme variants, transparent vector; updated 2026-12-28). Source of the per-theme PNGs: [`../brand/lockup/`](../brand/lockup/README.md).
- **`hero.png`** — README Hero (1440×900). On 2026-12-28 it was refreshed from **15B — Aureate Cobalt · Cobalt Engraving** with the new logo icon moved onto the **same row** as the huge wordmark, while keeping 15B's Didone wordmark (`Werden` roman + `Science` italic), tagline, labels and cobalt guilloche. Generated with Magpie gpt-image-2.6-flare from the 15B original + new dark lockup; the untouched 15B original is in [`hero/03-final/`](hero/03-final/).
- [`hero/`](hero/README.md) — **three-tier Hero asset library**: `01-exploration/` (20 exploration candidates) → `02-focus-variants/` (18 colour variants) → `03-final/` (selected 15B), plus generation manifests, prompts, and brand-kit snapshot.
- `features/` — README feature demo stills/GIFs.
- `wechat-qr.jpg` — WeChat group QR code.

The new brand lockup (light + dark, transparent) is in [`../brand/lockup/`](../brand/lockup/README.md); root README uses it through a `<picture>` element with `prefers-color-scheme`.

The hero and exploration images are generated artwork (Magpie / `beichenapi/gpt-image-2.6-flare`), not screenshots of the live workbench. See [`hero/README.md`](hero/README.md) for provenance, palette, hashes, and maintenance notes.
