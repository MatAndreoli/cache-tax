import { PING_LOG } from './constants'
import type { ForkUsage, PingCost, PingStatus, PingTally, State } from './types'
import { fmtDuration, fmtTok, fmtUsd } from './format'
import { pingUsd, priceOf, promptTokens } from './pricing'

export const emptyPingTally = (): PingTally => ({ count: 0, failed: 0, input: 0, read: 0, write: 0, output: 0, usd: 0, priced: true })

/** Adds one fork's billed usage to the session's ping log and tally. A failure that billed nothing (a refused request) is not a ping: returns null. */
export function recordPing(s: State, u: ForkUsage, status: PingStatus, at: number): PingCost | null {
  if (status !== 'ok' && u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens === 0) return null
  const price = priceOf(s.lastModel, s.ttl, promptTokens(u))
  const usd = price ? pingUsd(u, price) : null
  const ping: PingCost = { at, status, input: u.input_tokens, read: u.cache_read_input_tokens, write: u.cache_creation_input_tokens, output: u.output_tokens, usd }
  s.pings.push(ping)
  if (s.pings.length > PING_LOG) s.pings.shift()
  const t = s.pingTally
  t.count++
  if (status !== 'ok') t.failed++
  t.input += u.input_tokens
  t.read += u.cache_read_input_tokens
  t.write += u.cache_creation_input_tokens
  t.output += u.output_tokens
  t.usd += usd ?? 0
  t.priced = t.priced && usd !== null
  return ping
}

/** The line a ping leaves in the conversation: one fixed prefix to grep a saved session for, the ping's own tokens and cost, then the session's running total. */
export function pingLogText(s: State, p: PingCost): string {
  const t = s.pingTally
  const total = `${t.count} so far · ${fmtUsd(t.priced ? t.usd : null)}`
  return `cache-tax ping #${t.count} ${p.status === 'ok' ? 'ok' : `failed (${p.status})`} · ${s.lastModel ?? 'model unknown'} · ${pingCounts(p, p.usd)} · session ${total}`
}

export function pingCounts(p: { input: number; read: number; write: number; output: number }, usd: number | null): string {
  return `input ${fmtTok(p.input)} · read ${fmtTok(p.read)} · write ${fmtTok(p.write)} · output ${fmtTok(p.output)} · ${fmtUsd(usd)}`
}

/** The session's pings added up. */
export function pingTotalText(s: State): string {
  const t = s.pingTally
  if (!t.count) return 'none this session'
  return `${t.count} ping${t.count === 1 ? '' : 's'}${t.failed ? ` (${t.failed} failed)` : ''} · ${pingCounts(t, t.priced ? t.usd : null)}`
}

/** The last few pings, newest last, one per line. */
export function pingLogLines(s: State, now: number): string[] {
  return s.pings.map(p => `  ${fmtDuration(now - p.at)} ago ${p.status === 'ok' ? 'ok' : `failed (${p.status})`} · ${pingCounts(p, p.usd)}`)
}
