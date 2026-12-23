import type { EngineInterface } from 'claude-code'
import { MAX_RETRIES, REFRESH_MS } from './constants'
import type { State } from './types'
import { fmtClock, fmtDuration, fmtPeriod, fmtTok, fmtUsd } from './format'
import { defaultWindow, ttlOf, ttlSource } from './ttl'
import { breakEvenPings, coldUsd, priceOf, warmUsd } from './pricing'
import { pingTotalText } from './ping-log'

export function isCold(s: State, now: number): boolean {
  return s.lastRequestAt > 0 && !s.compacted && now - s.lastRequestAt >= ttlOf(s).ms
}

export function guardText(s: State, now: number): string {
  const price = priceOf(s.lastModel, s.ttl, s.ctx)
  const rate = price ? `$${price[1]}/MTok` : 'the cache-write rate'
  const warm = warmUsd(s)
  return `the prompt cache went cold ${fmtDuration(now - s.lastRequestAt - ttlOf(s).ms)} ago. Sending this re-writes ` +
    `up to ${s.ctx.toLocaleString('en-US')} tokens at ${rate} = ${fmtUsd(coldUsd(s))}` +
    (warm == null ? '' : ` (a warm turn would have cost ${fmtUsd(warm)})`) + '.'
}

/** A transcript resumed without the time of its last response: that response came after its first launch, so an hour after that launch the cache may be cold. */
export function mayBeCold(s: State, now: number): boolean {
  return s.resumedAt > 0 && !s.lastRequestAt && now - s.resumedAt >= ttlOf(s).ms
}

/** The line for a resumed session whose last response time never arrived: the cache may be cold, and this is what that would cost. */
export function unknownText(s: State): string {
  const price = priceOf(s.lastModel, s.ttl, s.ctx)
  const rate = price ? `$${price[1]}/MTok` : 'the cache-write rate'
  return `resumed with up to ${s.ctx.toLocaleString('en-US')} tokens of context and no time of its last response, so the cache may be cold. ` +
    `If it is, this message re-writes them at ${rate} = ${fmtUsd(coldUsd(s))}.`
}

/** The line for the status and the card, to the minute; the row above the prompt asks for the seconds too, since it redraws every few seconds. */
export function statusText(s: State, now: number, seconds = false): string | undefined {
  const left = seconds ? fmtClock : fmtDuration
  if (s.stopped) return `keepwarm stopped: ${s.stopped}`
  if (!s.deadline) return undefined
  const pingText = s.last ? ` · last ping read ${fmtTok(s.last.read)} ${fmtUsd(s.last.usd)}` : ''
  // Under five minutes the seconds count: rounded, a ping due in 4m30s would read as the five-minute cache's whole life.
  const untilPing = Math.max(0, s.lastRequestAt + s.every - now)
  const nextText = s.paused ? ' · paused, no client attached, resumes with the next message'
    : !s.lastRequestAt ? ' · waiting for the first turn'
    : s.compacted ? ' · waiting for the first turn after compaction'
    : isCold(s, now) ? ` · cold now, first ping ${fmtPeriod(s.every)} after the next turn`
    : s.waitForTurn ? ' · nothing to fork yet, first ping after the next turn'
    : s.retries ? ` · API busy, ping retry ${s.retries} of ${MAX_RETRIES}`
    : ` · ping in ${untilPing < 5 * 60 * 1000 && !seconds ? fmtPeriod(untilPing) : left(untilPing)}`
  return `keepwarm ${left(s.deadline - now)} left${nextText}${pingText}`
}

export function updateStatus($: EngineInterface, s: State, now: number) {
  if (s.hasBand) {
    $.ui.invalidate('ui.render')
    keepRefreshing($, s)
  } else $.ui.status(statusText(s, now))
}

/** The row's countdown is worked out when it is drawn, and nothing redraws it between this mod's own events, so it froze. While a window is open a light timer asks for a redraw; it is not the ping timer and sends nothing. */
export function keepRefreshing($: EngineInterface, s: State) {
  if (!s.hasBand || !s.deadline) {
    if (s.refresh) s.refresh.cancel()
    s.refresh = null
    return
  }
  if (s.refresh) return
  s.refresh = $.clock.after(REFRESH_MS, () => {
    s.refresh = null
    $.ui.invalidate('ui.render')
    keepRefreshing($, s)
  })
}

export function card(s: State, now: number): string {
  const lines: string[] = []
  lines.push(`${s.lastModel ?? 'model not seen yet'}`)
  if (s.compacted) lines.push('state       reset by compaction, waiting for the first turn')
  else if (s.resumedAt) lines.push(mayBeCold(s, now) ? 'state       unknown, resumed without the time of its last response' : `state       resumed without the time of its last response, warm for up to ${fmtDuration(s.resumedAt + ttlOf(s).ms - now)} more`)
  else if (!s.lastRequestAt) lines.push('state       no request yet this session')
  else if (isCold(s, now)) lines.push(`state       COLD, last request ${fmtDuration(now - s.lastRequestAt)} ago`)
  else lines.push(`state       warm, ${fmtDuration(s.lastRequestAt + ttlOf(s).ms - now)} left`)
  lines.push(`context     ${s.ctx.toLocaleString('en-US')} tokens`)
  lines.push(`cold cost   ${fmtUsd(coldUsd(s))} to re-write it (warm turn ${fmtUsd(warmUsd(s))})`)
  const always = s.always ? ' (always)' : ''
  const idle = s.always ? `off until the next turn, which arms ${fmtDuration(defaultWindow(s))} (always)` : `off (/keepwarm to arm it for ${fmtDuration(defaultWindow(s))})`
  lines.push(`keepwarm    ${s.deadline ? (statusText(s, now) ?? '').replace(/^keepwarm /, 'on, ') + always : s.stopped ? `stopped, ${s.stopped}${always}` : idle}`)
  lines.push(`cache ttl    ${s.ttl} (${ttlSource(s)}; /cache-tax ttl 5m|1h|auto)`)
  const pings = breakEvenPings(s)
  if (pings != null) lines.push(`break-even  up to ${pings} pings at the read rate cost one cold write, about ${fmtDuration(pings * s.every)} of idle at one ping per ${fmtPeriod(s.every)}`)
  lines.push(`guard       ${s.guard === 'refuse' ? 'refuse once (/cache-tax guard warn to only show the price)' : 'warn only (/cache-tax guard refuse to be stopped once)'}`)
  const paid = s.misses.reduce((a, m) => a + (m.usd ?? 0), 0)
  lines.push(`pings       ${pingTotalText(s)}`)
  lines.push(`session     ${s.misses.length} cold write${s.misses.length === 1 ? '' : 's'} paid, ${fmtUsd(paid)}`)
  return lines.join('\n')
}
