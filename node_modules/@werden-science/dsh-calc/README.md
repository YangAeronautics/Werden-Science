# @werden-science/dsh-calc

## Overview

Global DeepSeek Harness plugin for exact arithmetic, unit conversion, and calendar dates. It registers `calc_eval`, `calc_convert`, and `calc_date` on `ctx.tools` and does not depend on any other Werden package.

The package is an independently installable DSH bundle: `dsh.bundle.patch` points at `cordis.patch.yml`, which inserts the `werden-calc` row for `@werden-science/dsh-calc`. The science bundle continues to assemble the same `werden-calc` row, so existing science installs keep the calc tools. A pinned public install spec for a standalone calc bundle remains UNKNOWN until host contract H83 is re-tested.

The behavior follows `@magpie-community/tools-calc` at `magpie-community/plugins@86298250`. See `NOTICE.md`.

## Model Experience

- `calc_eval` returns an exact rational (`3/10`) and a decimal for rational operations. Roots and fractional powers return a labeled approximation. `rounded: true` means the decimal was cut at `places`.
- `calc_convert` converts data, time, length, mass, angle, CSS, and temperature units. `value` may be an expression.
- `calc_date` adds calendar durations and reports the gap to a second date. A `1d` step keeps the local clock time across a daylight-saving change. Omitted timezone means UTC.

#### KV Cache effect

The plugin adds three tool schemas to sessions where it is installed. It does not insert a system-prompt section.

## Known Limitations and Deferred Work

- In `calc_eval`, `sqrt(x)` and fractional powers of nonnegative bases use floating point. The result includes `approximate: true` and omits `exact`. Unit conversion accepts only exact expressions.
- `maxBits` cannot be configured above 1,000,000, and expressions cannot be configured above 4096 characters.
- Preset assignment (experiment, math, writing) is not wired here. That waits on a separate host check. Calc remains a standalone global package and must not depend on other `@werden-science/*` packages.
- A pinned public install spec for this bundle shape is not recorded here. Published `@werden-science/dsh-calc@0.2.0` currently has no `dsh.bundle` declaration.
- Science already inserts `werden-calc`. Installing this calc bundle into a profile that already has the science bundle would insert that same row id twice. Standalone calc is for profiles that do not already assemble science.
