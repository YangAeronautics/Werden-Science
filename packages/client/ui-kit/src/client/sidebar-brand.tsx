import { useId, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// Official Werden Science mark (2026-12-28): blue-gradient open orbit with a rising "1" / quill.
// Stops are the new lockup SVG gradients converted to OKLCH; DAY (light theme) and NIGHT (dark theme,
// brightened stops from the dark-theme SVG) keep the same geometry so the brand stays readable on both.
const DAY_WR = [
  ['0%', 'oklch(0.7694 0.1303 233.96)'], ['29%', 'oklch(0.7374 0.1380 236.37)'], ['46%', 'oklch(0.6664 0.1758 249.43)'],
  ['61%', 'oklch(0.6084 0.2128 256.78)'], ['73%', 'oklch(0.5706 0.2193 258.82)'], ['86%', 'oklch(0.5169 0.2253 261.13)'],
  ['100%', 'oklch(0.4676 0.2309 262.79)'],
] as const

const DAY_WO = [
  ['0%', 'oklch(0.7812 0.1295 235.77)', 1], ['30%', 'oklch(0.7376 0.1421 234.82)', 1], ['43%', 'oklch(0.6874 0.1571 243.01)', 1],
  ['57%', 'oklch(0.6253 0.1705 249.60)', 1], ['68%', 'oklch(0.5726 0.1799 253.79)', 1], ['74%', 'oklch(0.5550 0.1793 254.58)', 0.879],
  ['83%', 'oklch(0.5550 0.1793 254.58)', 0.571], ['91%', 'oklch(0.5550 0.1793 254.58)', 0.308], ['100%', 'oklch(0.5550 0.1793 254.58)', 0.126],
] as const

const NIGHT_WR = [
  ['0%', 'oklch(0.8685 0.0922 221.57)'], ['29%', 'oklch(0.8036 0.1198 232.49)'], ['46%', 'oklch(0.7411 0.1474 241.41)'],
  ['61%', 'oklch(0.6508 0.1902 254.03)'], ['73%', 'oklch(0.5975 0.2115 258.64)'], ['86%', 'oklch(0.5505 0.2309 261.35)'],
  ['100%', 'oklch(0.5064 0.2406 262.96)'],
] as const

const NIGHT_WO = [
  ['0%', 'oklch(0.8685 0.0922 221.57)', 1], ['30%', 'oklch(0.7802 0.1309 235.25)', 1], ['57%', 'oklch(0.6976 0.1540 243.39)', 1],
  ['68%', 'oklch(0.6165 0.1726 251.33)', 1], ['74%', 'oklch(0.5800 0.1756 253.29)', 1], ['100%', 'oklch(0.5550 0.1793 254.58)', 1],
] as const

// The synced sidebar has no brand slot. Only replace its label, never the host toggle.
export function SidebarBrand({ host, dark }: { host: HTMLElement; dark: boolean }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const wrId = `werden-wr-${uid}`
  const woId = `werden-wo-${uid}`
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const locate = () => {
      const header = host.querySelector<HTMLElement>('[data-slot="research-sidebar"]:not([data-collapsed]) > div:first-child')
      const candidate = header?.firstElementChild as HTMLElement | null
      setSlot(candidate?.textContent?.trim() === '科研工作台' ? candidate : null)
    }
    locate()
    const observer = new MutationObserver(locate)
    observer.observe(host, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [host])
  useLayoutEffect(() => {
    if (!slot) return
    const prior = slot.style.display
    slot.style.display = 'none'
    return () => { slot.style.display = prior }
  }, [slot])
  if (!slot?.parentElement) return null
  const wrStops = dark ? NIGHT_WR : DAY_WR
  const woStops = dark ? NIGHT_WO : DAY_WO
  return createPortal(
    <span
      data-werden-brand=""
      style={{
        order: -1,
        minWidth: 0,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        whiteSpace: 'nowrap',
        color: dark ? 'oklch(1 0 0)' : 'oklch(0.205 0.056 260)',
        font: "600 15px/1.2 'Inter', 'Segoe UI', Arial, sans-serif",
        letterSpacing: '-0.025em',
      }}
    >
      {/* Werden Science official mark (open orbit + rising 1 / quill) */}
      <svg
        width="26"
        height="26"
        viewBox="0 0 360 360"
        aria-hidden="true"
        data-slot="werden-logo"
        style={{ flexShrink: 0, display: 'block' }}
      >
        <defs>
          <linearGradient id={wrId} gradientUnits="userSpaceOnUse" x1="252.1" y1="-71.4" x2="7.6" y2="75.5">
            {wrStops.map(([offset, color]) => (
              <stop key={offset} offset={offset} stopColor={color} />
            ))}
          </linearGradient>
          <linearGradient id={woId} gradientUnits="userSpaceOnUse" x1="23.62" y1="-72.7" x2="-74.05" y2="227.91">
            {woStops.map(([offset, color, opacity]) => (
              <stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
            ))}
          </linearGradient>
        </defs>
        <g transform="translate(27.470 0) scale(0.722892) translate(-20 -20) translate(19.953 20.17) scale(0.47293) translate(-370.8 -96.7) scale(3.09)">
          <path
            fill={`url(#${wrId})`}
            d="M184.85 109.47C166.19 124.75 155.45 147.86 151.23 169.77C147.02 191.67 148.49 212.58 152.47 231.35C156.45 250.12 163.06 267.24 172.51 282.66C181.96 298.09 194.5 311.74 209.88 321.91C225.26 332.08 243.4 338.65 262.45 340.51C281.5 342.36 301.4 339.57 320.03 332.03C338.66 324.5 356.04 312.18 369.65 295.78C383.26 279.38 392.96 258.84 396.63 236.69C400.3 214.53 397.92 190.88 389.52 169.1C381.12 147.33 366.81 126.84 347.01 113.77L348.53 111.68C368.22 125.64 384.68 144.51 395.14 166.48C405.61 188.45 410.16 213.21 408.46 237.51C406.76 261.81 398.78 285.65 385.52 306.08C372.25 326.51 353.72 343.49 332.21 354.93C310.7 366.37 286.26 372.23 261.9 371.81C237.54 371.38 213.32 364.67 192.23 352.49C171.13 340.31 153.2 322.69 140.65 301.81C128.11 280.93 120.97 256.83 120.12 232.48C119.27 208.13 124.71 183.59 135.77 161.89C146.83 140.18 163.48 121.36 183.68 107.74Z"
          />
          <path
            fill={`url(#${woId})`}
            fillRule="evenodd"
            d="M355.6 31.3C327.98 36.84 322.07 51.04 300.67 65.4C276.68 81.49 248.99 91.35 221 98L232 138.7C250.34 138.81 266.79 137.02 284.2 131C264.76 196.53 244.31 262.88 229 329.5L236.6 330.7C258.27 281.84 275.18 230.03 289.3 178.5C284.56 207.38 276.56 235.82 268.8 264C282.97 230.44 299.32 187.84 307.3 152.5C296.59 215.22 270.33 272.16 251.4 332.5L255 333.4C267.53 299.35 277.42 269.07 287.18 233.45C294.17 207.94 302.85 180.78 312.12 156.1C328.44 112.62 345.1 74.97 355.6 31.3ZM247.4 320L243 331.6L244.6 332ZM264.4 323L259.8 334.2L262.2 334.8ZM314.7 80.3C299.08 80.07 289.42 88.97 285.8 104C301.21 103.08 309.6 94.46 314.7 80.3Z"
          />
        </g>
      </svg>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>Werden Science</span>
    </span>,
    slot.parentElement,
  )
}
