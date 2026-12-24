import type { EngineInterface, CommandRunInput } from 'claude-code'
import { DEFAULT_TTL, KEY_ALWAYS, KEY_GUARD, KEY_SOUND, KEY_TTL, MIN_PING_MS } from './constants'
import type { State } from './types'
import { fmtDuration, fmtPeriod, parseArgs, parseDuration } from './format'
import { defaultWindow, detectTtl, pingAfter, ttlOf, ttlSource } from './ttl'
import { pingLogLines, pingTotalText } from './ping-log'
import { card, isCold, statusText } from './status'
import { applyTtl, armedText, reseat, startWindow, stop } from './scheduler'
import { playSound } from './sound'

export async function runKeepwarm($: EngineInterface, s: State, e: CommandRunInput) {
  await reseat($, s)
  s.attended = true
  const words = parseArgs(e.args)
  const now = await $.clock.now()
  if (words[0] === 'off') {
    const wasAlways = s.always
    await stop($, s, null, true)
    return { text: wasAlways ? 'keepwarm is off, and always is off for every session from its next turn' : 'keepwarm is off' }
  }
  if (words[0] === 'always') {
    s.always = true
    await $.store.set(KEY_ALWAYS, true)
    await startWindow($, s, defaultWindow(s), pingAfter(s))
    const cold = isCold(s, now) ? `. The cache is cold now, so the first ping comes ${fmtPeriod(s.every)} after the next turn` : ''
    return { text: `keepwarm always on: every session stays warm until ${fmtDuration(defaultWindow(s))} after its last turn; /keepwarm off turns it off for good${cold}` }
  }
  if (words[0] === 'sound') {
    if (words[1] === undefined) return { text: `ping sound is ${(await $.store.get(KEY_SOUND)) === true ? 'on' : 'off'}; /keepwarm sound on|off changes it for every session` }
    if (words[1] !== 'on' && words[1] !== 'off') return { text: '/keepwarm sound takes on or off' }
    if (words[1] === 'off') {
      await $.store.delete(KEY_SOUND)
      return { text: 'ping sound is off for every session' }
    }
    await $.store.set(KEY_SOUND, true)
    // Played once now, so the person hears what a ping sounds like, or learns that it cannot play.
    const failed = await playSound($)
    return { text: 'ping sound is on for every session' + (failed ? `, but nothing played: ${failed}` : '') }
  }
  if (!words.length) {
    await startWindow($, s, defaultWindow(s), pingAfter(s))
    return { text: armedText(s, now, defaultWindow(s)) }
  }
  if (words[0] !== 'status') {
    const window = parseDuration(words[0])
    if (!window) return { text: 'keepwarm takes a window such as 90m or 2h, or always, off, sound, or status' }
    // "every 2m" is a testing knob and lasts only for the window it was given with.
    let every = pingAfter(s)
    if (words[1] === 'every') {
      const period = parseDuration(words[2] ?? '')
      // A period of the cache's whole hour or more would fire only once the cache is already cold.
      if (period == null || period < MIN_PING_MS || period >= ttlOf(s).ms) return { text: `every takes a period from ${fmtDuration(MIN_PING_MS)} to ${fmtDuration(ttlOf(s).ms - MIN_PING_MS)}` }
      every = period
    }
    await startWindow($, s, window, every)
    const rolls = s.always && (window < defaultWindow(s) || every !== pingAfter(s))
    return { text: armedText(s, now, window) + (rolls ? `. Always is on, so your next turn makes it at least ${fmtDuration(defaultWindow(s))} at one ping per ${fmtPeriod(pingAfter(s))}` : '') }
  }
  const lines = [statusText(s, now) ?? 'keepwarm is off']
  if (s.pingTally.count) lines.push(`pings ${pingTotalText(s)}`, ...pingLogLines(s, now))
  return { text: lines.join('\n') }
}

export async function runCacheTax($: EngineInterface, s: State, e: CommandRunInput) {
  await reseat($, s)
  const words = parseArgs(e.args)
  const now = await $.clock.now()
  if (words[0] === 'ttl') {
    const arg = words[1]
    if (arg === undefined) return { text: `cache ttl ${s.ttl} (${ttlSource(s)}); /cache-tax ttl 5m|1h|auto changes it` }
    if (arg !== '5m' && arg !== '1h' && arg !== 'auto') return { text: '/cache-tax ttl takes 5m, 1h or auto' }
    if (arg === 'auto') await $.store.delete(KEY_TTL)
    else await $.store.set(KEY_TTL, arg)
    s.ttlPinned = arg !== 'auto'
    const found = arg === 'auto' ? await detectTtl($) : null
    s.ttlFound = found !== null
    await applyTtl($, s, arg === 'auto' ? found ?? DEFAULT_TTL : arg)
    return { text: `cache ttl ${s.ttl}: pings every ${fmtPeriod(pingAfter(s))}, the default window ${fmtDuration(defaultWindow(s))}` + (arg === 'auto' ? (found ? ' (read from your Claude Code settings)' : ' (nothing sets one, so five minutes)') : '') }
  }
  if (words[0] === 'guard') {
    if (words[1] !== 'warn' && words[1] !== 'refuse') return { text: '/cache-tax guard takes warn or refuse' }
    s.guard = words[1]
    await $.store.set(KEY_GUARD, s.guard)
    return { text: s.guard === 'refuse' ? 'guard set to refuse once: a cold send is dropped with its price, the resend goes through' : 'guard set to warn: a cold send goes through with its price shown' }
  }
  return { text: card(s, now) }
}
