

/** The words of a command's argument. */
export function parseArgs(args: unknown): string[] {
  return String(args ?? '').trim().split(/\s+/).filter(Boolean)
}

export function parseDuration(text: string): number | null {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?$/.exec(text.trim())
  if (!m || (m[1] === undefined && m[2] === undefined)) return null
  return (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 * 1000
}

export function fmtDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 60000))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}m` : `${m}m`
}

/** A ping period, exact: 50m, 4m30s. fmtDuration would round four and a half minutes to the cache's whole five. */
export function fmtPeriod(ms: number): string {
  const sec = Math.round(ms / 1000) % 60
  return sec ? fmtClock(ms) : fmtDuration(ms)
}

/** A countdown to the second, for the row that redraws every few seconds: 49m12s, 1h05m12s, 45s. */
export function fmtClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor(total / 60) % 60
  const sec = String(total % 60).padStart(2, '0')
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m${sec}s`
  return m > 0 ? `${m}m${sec}s` : `${total % 60}s`
}

export function fmtUsd(usd: number | null): string {
  return usd == null ? 'n/a' : '$' + usd.toFixed(4)
}

export function fmtTok(n: number): string {
  return String(n)
}
