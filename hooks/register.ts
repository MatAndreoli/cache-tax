import { statusIcons } from './status-icons'
import type { Register } from 'claude-code'
import { BIG_TOKENS, COLD_WRITE_MIN_CTX, COLD_WRITE_SHARE, DEFAULT_TTL, KEY_ALWAYS, KEY_GUARD, KEY_TTL, MIN_PING_MS, UNATTENDED } from './constants'
import { fmtDuration, fmtTok, fmtUsd } from './format'
import { autoWarm, defaultWindow, detectTtl, isTtl, pingAfter, ttlOf } from './ttl'
import { priceOf, promptTokens } from './pricing'
import { guardText, isCold, mayBeCold, statusText, unknownText, updateStatus } from './status'
import { arm, deadlineKey, disarm, endConversation, everyKey, holdMs, markCompacted, outdate, pause, prune, reseat, seat, seedFromResume, startWindow, stop, unpause } from './scheduler'
import { freshState } from './state'
import { runCacheTax, runKeepwarm } from './commands'
import { OWN_COMMAND, suggest } from './autocomplete'

export { emptyPingTally } from './ping-log'
export { fmtClock, fmtDuration, parseDuration } from './format'
export { freshState } from './state'
export { resetForClear, seedFromResume } from './scheduler'

export type { ResumeFields, State } from './types'

export const register: Register = on => {
  const s = freshState()
  let light = false
  let noColor = false

  on('config.set', { key: 'theme' }, async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined) {
      light = typeof result.value === 'string' && result.value.startsWith('light')
      if (s.hasBand) $.ui.invalidate('ui.render')
    }
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const rest = await next(e)
    if (!s.hasBand || e.props.hasSurvey) return rest
    const now = await $.clock.now()
    const text = statusText(s, now, true)
    if (!text || (s.deadline && now >= s.deadline)) return rest
    const state = s.stopped ? 'stopped' : !s.lastRequestAt || s.compacted ? 'unknown' : isCold(s, now) ? 'cold' : 'warm'
    const color = noColor ? undefined : state === 'warm' ? 'success' : state === 'cold' ? (light ? '#c15f3c' : '#d97757') : undefined
    const { Box, Text } = $.ui.resolve(e)
    const asset = statusIcons[light ? 'light' : 'dark'][state === 'warm' || state === 'cold' ? state : 'neutral']
    const icon = noColor ? Text({ bold: true, children: ['[>]'] })
      : e.surface === 'terminal' ? $.ui.resolve(e).Image({ source: { png: asset.png }, columns: 3, rows: 1, alt: '[>]' })
      : e.surface === 'desktop' ? $.ui.resolve(e).Svg({ source: asset.svg, width: 18, height: 18, alt: 'Cache Tax' })
      : Text({ color, bold: true, children: ['[>]'] })
    return Box({ flexDirection: 'column', children: [
      rest,
      Box({ flexDirection: 'row', alignItems: 'center', children: [
        Box({ flexShrink: 0, children: [icon] }),
        Text({ children: [
          ' cache-tax · ',
          Text({ color, bold: true, children: [state] }),
          ` · ${text}`,
        ] }),
      ] }),
    ] })
  })

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    // The VS Code extension reports no surface, so its entrypoint says where it runs. Read only when the surface is unknown.
    const inVscode = e.surface !== 'terminal' && e.surface !== 'desktop' && await $.env.get('CLAUDE_CODE_ENTRYPOINT') === 'claude-vscode'
    s.localTerminal = e.surface === 'terminal'
    s.hasBand = e.surface === 'terminal' || e.surface === 'desktop' || inVscode
    const rows = await $.config.list()
    if (s.hasBand) {
      const theme = rows.find(row => row.key === 'theme')?.value
      light = typeof theme === 'string' && theme.startsWith('light')
      noColor = Boolean(await $.env.get('NO_COLOR'))
      $.ui.status(undefined)
    }
    const now = await seat($, s)
    await prune($, s, now)
    const saved = await $.store.get(deadlineKey(s))
    const savedEvery = await $.store.get(everyKey(s))
    const savedGuard = await $.store.get(KEY_GUARD)
    const savedTtl = await $.store.get(KEY_TTL)
    s.ttlPinned = isTtl(savedTtl)
    const found = isTtl(savedTtl) ? null : await detectTtl($, rows)
    s.ttlFound = found !== null
    s.ttl = isTtl(savedTtl) ? savedTtl : found ?? DEFAULT_TTL
    s.deadline = typeof saved === 'number' && saved > now ? saved : 0
    s.every = typeof savedEvery === 'number' && savedEvery >= MIN_PING_MS && savedEvery < ttlOf(s).ms ? savedEvery : pingAfter(s)
    s.guard = savedGuard === 'warn' ? 'warn' : 'refuse'
    s.always = (await $.store.get(KEY_ALWAYS)) === true
    // Always means a fresh default window every session, whatever the last one left behind.
    if (s.always) await startWindow($, s, defaultWindow(s), pingAfter(s))
    // The classic start arms a restored window too, but a managed plugin above this tier may continue beneath it; arming twice leaves one timer.
    else if (s.deadline) await arm($, s)
    await $.command.register({
      name: 'keepwarm',
      description: 'Keep the prompt cache warm: bare for the default window, one such as 90m, always, off, sound on|off, or status (cache-tax)',
      argumentHint: '[90m | always | off | sound on|off | status]',
      immediate: true,
    })
    await $.command.register({
      name: 'cache-tax',
      description: 'Prompt cache state, cold price and this session\'s cold writes; ttl 5m|1h|auto; guard warn|refuse (cache-tax, the Mod)',
      argumentHint: '[status | ttl 5m|1h|auto | guard warn | guard refuse]',
      immediate: true,
    })
    // The hook form of cache-tax ships a /cache-tax:status skill; both installed means two guards.
    const commands = await $.command.list()
    if (commands.some(c => c.name === 'cache-tax:status')) {
      $.ui.log('the hook form (cache-tax@claude-code-hooks) is also installed, so a cold send is warned about or refused twice. Uninstall it, or /cache-tax guard warn here.')
    }
    updateStatus($, s, now)
    return r
  })

  // On Team and Enterprise accounts a managed plugin seated above this tier handles classic.* and continues beneath it, so
  // nothing here is relied on alone: session.end carries the /clear, turn.step the compaction, and the engine's own figures
  // the resumed context. What arrives here refines that, once: a clear already ended is only seated, a seat is never redone.
  // A client joining or leaving. The terminal raises neither, so a session a terminal draws never pauses; an editor's chat
  // tab is a client, and when the last one leaves nobody can read this process's row any more.
  on('session.attach', async ($, e, next) => {
    s.clients.add(e.clientId)
    await unpause($, s, 'attach')
    return next(e)
  })

  on('session.detach', async ($, e, next) => {
    s.clients.delete(e.clientId)
    // Any reason: a tab closed in the editor can leave the process running with no client and no session.end.
    if (!s.clients.size && !s.localTerminal) await pause($, s, `detach:${e.reason}`)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // Any other end: the process is going, and a timer must not fire into it. The window stays stored for a later resume.
    if (e.reason !== 'clear' && e.reason !== 'resume') await pause($, s, `end:${e.reason}`)
    // Only the conversation this state sits in: after the classic start of the next one, the old id is history.
    if ((e.reason === 'clear' || e.reason === 'resume') && e.sessionId === s.sid) await endConversation($, s, e.reason)
    return next(e)
  })

  // Resume fields seed the guard before any turn of the resumed session has run.
  on('classic.SessionStart', async ($, e, next) => {
    const r = await next(e)
    // A resumed or cleared conversation is not the one a ping in flight was sent for.
    outdate(s)
    // The conversation moved under this state without session.end reaching it: the payload names another id, or a
    // clear names none. One that already seated the new id (a command ran first) is left as it is.
    if (s.sid && (e.session_id === undefined ? e.source === 'clear' : e.session_id !== s.sid)) await endConversation($, s, e.source === 'clear' ? 'clear' : 'resume')
    // No session.start fires after /clear, so this is where always arms the new conversation.
    await reseat($, s)
    if (e.source === 'clear') return r
    const line = seedFromResume(s, e, await $.clock.now())
    if (line) $.ui.log(line)
    // The seeded clock decides whether a restored or always window pings before the first turn: never when it is cold.
    await arm($, s)
    return r
  })

  on('command.run', { command: 'keepwarm' }, ($, e) => runKeepwarm($, s, e))

  on('command.run', { command: 'cache-tax' }, ($, e) => runCacheTax($, s, e))

  on('prompt.autocomplete', { text: OWN_COMMAND }, async ($, e, next) => ({ suggestions: [...(await next(e)).suggestions, ...suggest(e)] }))

  // The message that pays. Only its first character is read.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'plugin') return next(e)
    // A person's message: this process is in use, so a window may ping. Prompts nobody sent (a notification, a schedule) prove nothing.
    const arrived = !UNATTENDED.has(e.origin.kind) && !s.attended
    const back = !UNATTENDED.has(e.origin.kind) && s.paused
    if (back) s.paused = false
    if (arrived) s.attended = true
    await reseat($, s)
    // The window waited for a person; the timer set while it waited sends nothing, so it is set again now.
    if ((arrived || back) && s.deadline) await arm($, s)
    if (typeof e.text !== 'string' || e.text.trimStart().startsWith('/')) return next(e)
    const now = await $.clock.now()
    // Without the time of the last response nothing says whether the cache is cold: the price is shown once and the message goes through.
    if (s.resumedAt) {
      const cold = mayBeCold(s, now)
      s.resumedAt = 0
      if (cold && s.ctx >= BIG_TOKENS) $.ui.log(unknownText(s))
      return next(e)
    }
    if (!isCold(s, now) || s.ctx < BIG_TOKENS) return next(e)
    // A refused prompt that no person sent would be lost: nobody is there to send it again.
    const unattended = UNATTENDED.has(e.origin.kind)
    if (s.guard === 'warn' || unattended) {
      $.ui.log(`${guardText(s, now)} Sending anyway${unattended ? `, since this ${e.origin.kind} prompt cannot be sent again` : ''}; keepwarm will hold the cache for ${fmtDuration(holdMs(s))} once it lands.`)
      s.coldWritePending = true
      return next(e)
    }
    if (s.ackedAt === s.lastRequestAt) {
      s.ackedAt = 0
      s.coldWritePending = true
      return next(e)
    }
    s.ackedAt = s.lastRequestAt
    return { drop: `cache-tax: ${guardText(s, now)} Send it again to pay it, and keepwarm will then hold the cache for ${fmtDuration(holdMs(s))}. Or /clear and start from a note.` }
  })

  on('turn.step', async function* ($, e, next) {
    if (!e.agentId) {
      await reseat($, s)
      // The off count when the turn's first request went out: an off after it wins over what the turn opens.
      if (e.index === 0) s.turnOffs = s.offs
      // A compaction leaves a summary where tens of messages were; a rewind takes a few off. A request over fewer than half the
      // last one's messages is read as a compaction, whether or not session.compact arrived. The context stays as it was, so
      // turn.complete still scores a cold write this turn paid against it before the live figure replaces it.
      if (e.messageCount * 2 < s.transcript) markCompacted(s)
      s.transcript = e.messageCount
      s.paused = false
      // Only a request sent before any compaction this turn saw can hold a cold write; what follows one is the summary.
      if (!s.compacted) s.steps++
      s.lastRequestAt = await $.clock.now()
      // The timer follows the cache clock: a window armed before this turn's first request, or by an earlier turn, would otherwise
      // wait for the turn to end, which is the long stretch (a subagent running, say) the cache needs the ping in.
      if (s.deadline) await arm($, s)
    }
    const r = yield* next(e)
    // Each request's write is priced at its own model's rate (the model can change inside a turn), not the turn's sum.
    const u = r.usage
    if (!e.agentId && u && !s.compacted) {
      const price = priceOf(u.model || e.model, s.ttl, promptTokens(u))
      const was = s.stepWrites ?? { tokens: 0, usd: 0, priced: true }
      s.stepWrites = { tokens: was.tokens + u.cache_creation_input_tokens, usd: was.usd + (price ? u.cache_creation_input_tokens * price[1] / 1e6 : 0), priced: was.priced && price != null }
    }
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId) return r
    s.paused = false
    // A response reached the cache in this process, so it has been used: from here a window may ping.
    if (e.usage) s.attended = true
    // An off at any point in this turn wins over every window the turn would open; a host that raised no
    // step falls back to the count at completion.
    const offs = s.turnOffs ?? s.offs
    s.turnOffs = null
    const now = await $.clock.now()
    // A sleeping host may deliver this turn before the expired window's timer.
    if (s.deadline && now >= s.deadline) await stop($, s, null)
    // turn.step stamps the exact request time; when no step of this turn did, the turn's end is the floor.
    // A turn aborted before it sent anything touched no cache, so it leaves the clock alone.
    if ((e.usage || !e.isAborted) && now - s.lastRequestAt > e.durationMs) s.lastRequestAt = now
    const compacted = s.compacted
    s.compacted = false
    if (s.lastRequestAt) s.resumedAt = 0
    s.waitForTurn = false
    s.ackedAt = 0
    // Always covers any break up to the default window after a turn that reached the cache (a turn that failed before
    // any response touched nothing, and its cache may be cold): a window of at least the default length at the default
    // period, which brings back a stopped window and replaces a shorter one or a testing period. Another session's
    // /keepwarm off or /keepwarm always changes the shared switch, so every such turn reads it.
    if (e.usage) {
      const shared = (await $.store.get(KEY_ALWAYS)) === true
      if (s.offs === offs) s.always = shared
      if (s.always) await startWindow($, s, Math.max(defaultWindow(s), s.deadline - now), pingAfter(s), offs)
    }
    const u = e.usage
    if (u) {
      if (u.model) s.lastModel = u.model
      const prev = s.ctx
      // A turn's usage is its responses summed, so a ten-step turn reports ten
      // reads of the context. The live window is the engine's figure; the sum
      // is only the fallback for a host that reports no tokens.
      const written = u.cache_creation_input_tokens
      const live = (await $.session.usage()).context.tokens
      s.ctx = live && live > 0 ? live : u.input_tokens + u.cache_read_input_tokens + written
      // A compaction since the last complete turn: what followed it is the summary, no cold write, so the turn is scored
      // on the requests before it alone. None before it leaves nothing to score, whatever the guard saw; requests before
      // it that reported no usage leave only the turn's total, an upper bound kept for a send the guard saw go cold.
      const writes = s.stepWrites
      const write = !compacted ? written : writes ? writes.tokens : s.steps && s.coldWritePending ? written : 0
      const full = prev > COLD_WRITE_MIN_CTX && write >= COLD_WRITE_SHARE * prev
      if (full || (s.coldWritePending && write > 0)) {
        // Priced per request when the steps reported usage; otherwise at the rate of the last model seen.
        const price = priceOf(s.lastModel, s.ttl, s.ctx)
        const usd = writes?.priced ? writes.usd : price ? write * price[1] / 1e6 : null
        s.misses.push({ at: now, tokens: write, usd })
        const extend = s.deadline < now + autoWarm(s) && s.offs === offs
        if (extend) await startWindow($, s, autoWarm(s), s.every, offs)
        $.ui.log(`cold write of ${fmtTok(write)} tokens paid (${fmtUsd(usd)}).` +
          (extend ? ` Keeping the cache warm for ${fmtDuration(autoWarm(s))} so it is not paid again today; /keepwarm off to stop.` : ''))
      }
    }
    s.coldWritePending = false
    s.stepWrites = null
    s.steps = 0
    await arm($, s)
    return r
  })

  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) {
      markCompacted(s)
      // Between turns nothing is left to score, and the next turn's summary write is not a cold write.
      s.ctx = 0
      disarm(s)
      await arm($, s)
    }
    return r
  })
}

