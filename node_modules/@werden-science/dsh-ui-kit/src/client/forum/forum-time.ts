/** Relative/absolute time helpers for the forum shell (injectable `now` for frozen screenshots). */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

function parseTime(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** "刚刚 / N 分钟前 / N 小时前 / N 天前 / YYYY-MM-DD"; empty string for missing/invalid input. */
export function formatRelativeTime(value: string | null | undefined, nowMs: number): string {
  const time = parseTime(value)
  if (time === null) return ''
  const delta = nowMs - time
  if (delta < 0) return '刚刚'
  if (delta < MINUTE) return '刚刚'
  if (delta < HOUR) return `${Math.floor(delta / MINUTE)} 分钟前`
  if (delta < DAY) return `${Math.floor(delta / HOUR)} 小时前`
  if (delta < 30 * DAY) return `${Math.floor(delta / DAY)} 天前`
  return formatAbsoluteDate(value)
}

/** Local calendar date `YYYY-MM-DD`. */
export function formatAbsoluteDate(value: string | null | undefined): string {
  const time = parseTime(value)
  if (time === null) return ''
  const date = new Date(time)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  return `${year}-${month}-${String(date.getDate()).padStart(2, '0')}`
}
