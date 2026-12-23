import { describe, expect, mock, test, tier } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { emptyPingTally, freshState, resetForClear } from '../hooks/register'
import { MIN, HOUR, START, session, usage, turn, run, prompt, world, warm, nothing, busy } from './helpers'

tier('user')

describe('ping failures', () => {
  test('after a restart with nothing to fork, the window waits for the next turn instead of stopping', async ($, on) => {
    const clock = mock.clock(on, { now: 10 * HOUR })
    const store = new Map<string, unknown>([['deadline:S1', 13 * HOUR]])
    const w = world(on, [{ isAnswered: false, reason: 'nothing-to-fork' }, warm], { store })
    await $.session.start(session)
    await $.classic.SessionStart({ session_id: 'S1', source: 'resume', seconds_since_last_response: 40 * 60, context_tokens: 200000 })
    await $.prompt.submit(prompt('hi'))
    await clock.advance(10 * MIN)
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toBe('keepwarm 2h50m left · nothing to fork yet, first ping after the next turn')
    expect(store.get('deadline:S1')).toBe(13 * HOUR)
    await clock.advance(HOUR)
    expect(w.forks.length).toBe(1)
    await $.turn.complete(turn())
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(2)
    expect(w.status.at(-1)).toMatch(/ping in 50m · last ping read 200000/)
  })

  for (const status of [429, 529, 500, null]) {
    test(`an API error ${status} is retried and the loop goes on once a ping lands`, async ($, on) => {
      const clock = mock.clock(on, { now: START })
      const w = world(on, [{ isAnswered: false, reason: 'api-error', status, error: 'rate_limit', usage: usage() }, warm, warm])
      await $.session.start(session)
      await $.turn.complete(turn())
      await $.command.run(run('keepwarm', '3h'))
      await clock.advance(50 * MIN)
      expect(w.forks.length).toBe(1)
      expect(w.status.at(-1)).toBe('keepwarm 2h10m left · API busy, ping retry 1 of 3')
      await clock.advance(MIN)
      expect(w.forks.length).toBe(2)
      expect(w.status.at(-1)).toMatch(/ping in 50m · last ping read 200000/)
      await clock.advance(50 * MIN)
      expect(w.forks.length).toBe(3)
    })
  }

  test('a lasting 429 stops after three retries, before the cache goes cold', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [busy, busy, busy, busy])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(57 * MIN)
    expect(w.forks.length).toBe(4)
    expect(w.status.at(-1)).toBe('keepwarm stopped: the API call failed (429) after 3 retries')
    await clock.advance(2 * HOUR)
    expect(w.forks.length).toBe(4)
  })

  test('a retry that would land within a minute of the cache going cold is not tried', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [busy])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h every 58m'))
    await clock.advance(58 * MIN)
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toBe('keepwarm stopped: the API call failed (429)')
  })
})

describe('stale and late ping results', () => {
  // The tsconfig loads no DOM or Node types; the runtime has a real setTimeout to let a released fork finish.
  const realTimer = globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }
  const settle = () => new Promise<void>(r => { realTimer.setTimeout(r, 20) })
  const gated = () => {
    let release = () => {}
    return { gate: () => new Promise<void>(r => { release = r }), release: () => release() }
  }

  test('a 429 that lands after a compaction schedules no retry', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const g = gated()
    const w = world(on, [busy], { gate: g.gate })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
    g.release()
    await settle()
    await clock.advance(5 * MIN)
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toBe('keepwarm 2h10m left · waiting for the first turn after compaction')
  })

  test('a 429 that lands after /clear with always on leaves the new window alone', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const store = new Map<string, unknown>([['always', true]])
    let sid = 'S1'
    const g = gated()
    const w = world(on, [busy], { store, sid: () => sid, gate: g.gate })
    await $.session.start(session)
    await $.turn.complete(turn())
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
    sid = 'S2'
    await $.classic.SessionStart({ source: 'clear' })
    g.release()
    await settle()
    expect(store.get('deadline:S2')).toBe(START + 50 * MIN + 6 * HOUR)
    expect(w.status.at(-1)).toBe('keepwarm 6h00m left · waiting for the first turn')
  })

  test('nothing to fork that lands after a turn does not hold the next ping', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const g = gated()
    const w = world(on, [nothing, warm], { gate: async () => { if (w.forks.length === 1) await g.gate() } })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    await $.turn.complete(turn())
    g.release()
    await settle()
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(2)
    expect(w.status.at(-1)).toMatch(/ping in 50m · last ping read 200000/)
  })

  test('a retry whose timer fires inside the last minute is not sent', async ($, on) => {
    let now = START
    const timers: Array<() => void> = []
    on('clock.now', () => ({ value: now }))
    on('clock.after', () => new Promise<{ value: void }>(r => { timers.push(() => r({ value: undefined })) }))
    const w = world(on, [busy, warm])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    now += 50 * MIN
    timers.at(-1)?.()
    await settle()
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toBe('keepwarm 2h10m left · API busy, ping retry 1 of 3')
    // The host slept through the retry's one-minute slot and wakes 30 seconds before the cache goes cold.
    now += 9.5 * 60 * 1000
    timers.at(-1)?.()
    await settle()
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toBe('keepwarm stopped: the API call failed (429) after 1 retry')
  })
})

describe('per-request pricing and window extension', () => {
  const settle = () => new Promise<void>(r => { (globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }).setTimeout(r, 20) })
  const haiku = (read: number, write: number) => usage({ model: 'claude-haiku-5-5', cache_read_input_tokens: read, cache_creation_input_tokens: write })
  const step = async ($: Parameters<TestBody>[0], index: number) => {
    for await (const c of $.turn.step({ turnId: 'comeback', index, model: 'claude-haiku-5-5', messageCount: 2 })) void c
  }

  test('each request takes the Haiku tier of its own prompt, not of the turn\'s sum', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [], { steps: [haiku(0, 80000), haiku(0, 80000)] })
    await $.session.start(session)
    await $.command.run(run('cache-tax', 'guard warn'))
    await $.turn.complete(turn({ usage: haiku(0, 90000) }))
    await clock.advance(2 * HOUR)
    await step($, 0)
    await step($, 1)
    // Two prompts of 80,000, each under 100k, at $0.20: not one of 160,000 at $1.
    await $.turn.complete(turn({ usage: haiku(0, 160000) }))
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/session     1 cold write paid, \$0\.0320/)
  })

  test('a ping is priced at the tier of the prompt it sent', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [{ read: 80000, write: 0 }], { live: { tokens: 80000 } })
    await $.session.start(session)
    await $.turn.complete(turn({ usage: haiku(80000, 0) }))
    await $.command.run(run('keepwarm', ''))
    await clock.advance(50 * MIN)
    // 80,000 read at $0.01, not at the long-prompt $0.05.
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/pings       1 ping · input 2 · read 80000 · write 0 · output 1 · \$0\.0008/)
  })

  test('a turn\'s writes are priced per request, each at its own model\'s rate', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const sonnet = usage({ model: 'claude-sonnet-5-5', cache_read_input_tokens: 0, cache_creation_input_tokens: 100000 })
    world(on, [], { steps: [sonnet, haiku(100000, 50000)] })
    await $.session.start(session)
    await $.command.run(run('cache-tax', 'guard warn'))
    await $.turn.complete(turn({ usage: haiku(0, 99000) }))
    await clock.advance(2 * HOUR)
    await step($, 0)
    await step($, 1)
    // 100,000 at Sonnet's $4 plus 50,000 at Haiku's $1.
    await $.turn.complete(turn({ usage: haiku(100000, 150000) }))
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/session     1 cold write paid, \$0\.4500/)
  })

  test('a ping out when /keepwarm extends the window still counts', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    let release = () => {}
    const w = world(on, [warm, warm], { gate: async () => { if (w.forks.length === 1) await new Promise<void>(r => { release = r }) } })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
    await $.command.run(run('keepwarm', '6h'))
    release()
    await settle()
    expect(w.status.at(-1)).toMatch(/ping in 50m · last ping read 200000/)
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(2)
  })
})

describe('pings in flight', () => {
  const settle = () => new Promise<void>(r => { (globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }).setTimeout(r, 20) })
  // Holds the first fork until released; later forks answer at once.
  const holdFirst = (w: () => { forks: number[] }) => {
    let release = () => {}
    const gate = async () => { if (w().forks.length === 1) await new Promise<void>(r => { release = r }) }
    return { gate, release: () => release() }
  }

  test('extending the window while a ping is out sends no second ping, and a cold reply then stops it', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const h = holdFirst(() => w)
    const w = world(on, [{ read: 0, write: 200000 }, warm], { gate: h.gate })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    await $.command.run(run('keepwarm', '6h'))
    await clock.advance(5 * 1000)
    expect(w.forks.length).toBe(1)
    h.release()
    await settle()
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toMatch(/keepwarm stopped: the ping read 0 and wrote 200000/)
  })

  test('a main request while a ping is out supersedes its cold reply', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const h = holdFirst(() => w)
    const w = world(on, [{ read: 0, write: 200000 }, warm], { gate: h.gate })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    await clock.advance(MIN)
    for await (const c of $.turn.step({ turnId: 'next', index: 0, model: 'claude-sonnet-5-5', messageCount: 3 })) void c
    h.release()
    await settle()
    expect(w.status.at(-1)).not.toMatch(/stopped/)
    await $.turn.complete(turn())
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(2)
    expect(w.status.at(-1)).toMatch(/ping in 50m · last ping read 200000/)
  })

  test('a turn aborted before any request keeps the reply of a ping that was out', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const h = holdFirst(() => w)
    const w = world(on, [warm, warm], { gate: h.gate })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    await clock.advance(MIN)
    await $.turn.complete(turn({ isAborted: true, usage: undefined }))
    h.release()
    await settle()
    expect(w.status.at(-1)).toMatch(/last ping read 200000/)
    // The next ping counts from the ping's own read, not from the aborted turn.
    await clock.advance(49 * MIN)
    expect(w.forks.length).toBe(2)
  })
})

describe('ping timing races', () => {
  const settle = () => new Promise<void>(r => { (globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }).setTimeout(r, 20) })

  test('a timer that fires while another ping waits on the clock never sends a second fork', async ($, on) => {
    let now = START
    let hold: Promise<void> | null = null
    let releaseClock = () => {}
    const timers: Array<() => void> = []
    on('clock.now', async () => {
      const h = hold
      hold = null
      if (h) await h
      return { value: now }
    })
    on('clock.after', () => new Promise<{ value: void }>(r => { timers.push(() => r({ value: undefined })) }))
    // Ping B's fork stays out until released, so it is in flight when A resumes.
    let releaseFork = () => {}
    const w = world(on, [warm, warm], { gate: async () => { if (w.forks.length === 1) await new Promise<void>(r => { releaseFork = r }) } })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    now += 50 * MIN
    // Ping A's clock read is held; the extension's own reads go through.
    hold = new Promise<void>(r => { releaseClock = r })
    timers.at(-1)?.()
    await settle()
    await $.command.run(run('keepwarm', '6h'))
    now += 1000
    timers.at(-1)?.()
    await settle()
    expect(w.forks.length).toBe(1)
    releaseClock()
    await settle()
    expect(w.forks.length).toBe(1)
    releaseFork()
    await settle()
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toMatch(/last ping read 200000/)
  })

  test('a superseded reply followed by an early timer still leaves the window armed', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    let release = () => {}
    const w = world(on, [warm, warm], { gate: async () => { if (w.forks.length === 1) await new Promise<void>(r => { release = r }) } })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    await $.command.run(run('keepwarm', '6h'))
    // A long tool call: the turn's first request lands, and the turn does not complete.
    for await (const c of $.turn.step({ turnId: 'long', index: 0, model: 'claude-sonnet-5-5', messageCount: 3 })) void c
    release()
    await settle()
    await clock.advance(2 * 1000)
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(2)
  })
})

describe('retry after a window extension', () => {
  const settle = () => new Promise<void>(r => { (globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }).setTimeout(r, 20) })

  test('a 429 that lands after /keepwarm extends the window waits the full retry delay', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    let release = () => {}
    const w = world(on, [busy, warm], { gate: async () => { if (w.forks.length === 1) await new Promise<void>(r => { release = r }) } })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    await $.command.run(run('keepwarm', '6h'))
    release()
    await settle()
    expect(w.status.at(-1)).toMatch(/API busy, ping retry 1 of 3/)
    // The extension's one-second timer is gone; only the one-minute retry remains.
    await clock.advance(30 * 1000)
    expect(w.forks.length).toBe(1)
    await clock.advance(30 * 1000)
    expect(w.forks.length).toBe(2)
    expect(w.status.at(-1)).toMatch(/last ping read 200000/)
  })
})

describe('one timer at a time', () => {
  const settle = () => new Promise<void>(r => { (globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }).setTimeout(r, 20) })

  test('a 429 that lands while /keepwarm is reading the clock leaves one live timer', async ($, on) => {
    let now = START
    let holdNext = false
    let releaseClock = () => {}
    const timers: Array<() => void> = []
    on('clock.now', async () => {
      if (holdNext) {
        holdNext = false
        await new Promise<void>(r => { releaseClock = r })
      }
      return { value: now }
    })
    on('clock.after', () => new Promise<{ value: void }>(r => { timers.push(() => r({ value: undefined })) }))
    // The extension writes its deadline, then arms; holding the next clock read pauses it inside arm().
    let watch = false
    class Store extends Map<string, unknown> {
      override set(key: string, value: unknown) {
        if (watch && key === 'deadline:S1') holdNext = true
        return super.set(key, value)
      }
    }
    let releaseFork = () => {}
    const w = world(on, [busy, busy, busy, warm], { store: new Store(), gate: async () => { if (w.forks.length === 1) await new Promise<void>(r => { releaseFork = r }) } })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    now += 50 * MIN
    timers.at(-1)?.()
    await settle()
    expect(w.forks.length).toBe(1)
    const before = timers.length
    watch = true
    const extension = $.command.run(run('keepwarm', '6h'))
    await settle()
    releaseFork()
    await settle()
    releaseClock()
    await extension
    await settle()
    // Two timers were set since the first ping: the retry's, then the extension's. Fire the extension's at
    // one second and the retry's at its minute, a beat apart, as the host would; only a live timer may send.
    expect(timers.length - before).toBe(2)
    now += 1000
    timers[before + 1]?.()
    await settle()
    expect(w.forks.length).toBe(2)
    now += MIN
    timers[before]?.()
    await settle()
    expect(w.forks.length).toBe(2)
  })
})

describe('a paused ping yields to a newer schedule', () => {
  const settle = () => new Promise<void>(r => { (globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }).setTimeout(r, 20) })

  test('a ping paused on the clock does not send after a newer ping set a retry', async ($, on) => {
    let now = START
    let holdNext = false
    let releaseClock = () => {}
    const timers: Array<() => void> = []
    on('clock.now', async () => {
      if (holdNext) {
        holdNext = false
        await new Promise<void>(r => { releaseClock = r })
      }
      return { value: now }
    })
    on('clock.after', () => new Promise<{ value: void }>(r => { timers.push(() => r({ value: undefined })) }))
    const w = world(on, [busy, busy, busy, busy])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    now += 50 * MIN
    // Ping A pauses on its clock read.
    holdNext = true
    timers.at(-1)?.()
    await settle()
    // The extension sets timer B; B pings, gets a 429 and schedules a one-minute retry.
    await $.command.run(run('keepwarm', '6h'))
    now += 1000
    timers.at(-1)?.()
    await settle()
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toMatch(/API busy, ping retry 1 of 3/)
    releaseClock()
    await settle()
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toMatch(/API busy, ping retry 1 of 3/)
  })
})

describe('a window armed before the turn that needs it', () => {
  test('pings four and a half minutes after the turn\'s first request, not when the turn ends', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm, warm], { env: {} })
    await $.session.start(session)
    await $.command.run(run('keepwarm', '2h'))
    for await (const c of $.turn.step({ turnId: 'long', index: 0, model: 'claude-sonnet-5-5', messageCount: 3 })) void c
    await clock.advance(4 * MIN)
    expect(w.forks.length).toBe(0)
    await clock.advance(0.5 * MIN)
    expect(w.forks.length).toBe(1)
    await clock.advance(4.5 * MIN)
    expect(w.forks.length).toBe(2)
  })

  test('a subagent\'s own steps do not move the timer', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm], { env: {} })
    await $.session.start(session)
    await $.command.run(run('keepwarm', '2h'))
    for await (const c of $.turn.step({ turnId: 'long', index: 0, model: 'claude-sonnet-5-5', messageCount: 3 })) void c
    await clock.advance(2 * MIN)
    for await (const c of $.turn.step({ turnId: 'sub', index: 0, model: 'claude-sonnet-5-5', messageCount: 2, agentId: 'a1' })) void c
    await clock.advance(2.5 * MIN)
    expect(w.forks.length).toBe(1)
  })
})

describe('ping cost tally', () => {
  const settle = () => new Promise<void>(r => { (globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown }).setTimeout(r, 20) })
  const zero = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

  test('the card adds up the session\'s pings and the status lists each one', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [{ read: 200000, write: 0, out: 1 }, { read: 200000, write: 0, out: 5 }])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '6h'))
    await clock.advance(50 * MIN)
    await clock.advance(50 * MIN)
    const card = await $.command.run(run('cache-tax', ''))
    expect(card.text).toMatch(/pings       2 pings · input 4 · read 400000 · write 0 · output 6 · \$0\.0401/)
    const status = (await $.command.run(run('keepwarm', 'status'))).text
    expect(status).toMatch(/\npings 2 pings · input 4 · read 400000/)
    expect(status).toMatch(/\n  50m ago ok · input 2 · read 200000 · write 0 · output 1 · \$0\.0200/)
    expect(status).toMatch(/\n  0m ago ok · input 2 · read 200000 · write 0 · output 5 · \$0\.0201/)
  })

  test('before any ping the card says none and the status stays a single line', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/pings       none this session/)
    expect((await $.command.run(run('keepwarm', 'status'))).text).not.toMatch(/\n/)
  })

  test('the status keeps the last five pings while the tally counts all of them', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, Array.from({ length: 7 }, () => warm))
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '6h'))
    for (let i = 0; i < 7; i++) await clock.advance(50 * MIN)
    const status = (await $.command.run(run('keepwarm', 'status'))).text ?? ''
    expect(status).toMatch(/\npings 7 pings · input 14 · read 1400000/)
    expect(status.split('\n').filter(line => / ago ok · /.test(line)).length).toBe(5)
  })

  test('a reply that lands after a compaction was billed and still counts', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    let release = () => {}
    const w = world(on, [warm], { gate: () => new Promise<void>(r => { release = r }) })
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
    release()
    await settle()
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/pings       1 ping · input 2 · read 200000/)
  })

  test('an empty reply was billed: it counts as a failed ping', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [{ isAnswered: false, reason: 'empty-reply', usage: { ...zero, input_tokens: 2, output_tokens: 30, cache_read_input_tokens: 200000 } }])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/pings       1 ping \(1 failed\) · input 2 · read 200000 · write 0 · output 30 · \$0\.0203/)
    expect((await $.command.run(run('keepwarm', 'status'))).text).toMatch(/\n  0m ago failed \(empty\) · input 2 · read 200000/)
  })

  test('an aborted ping keeps the usage that came back before the cut', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [{ isAnswered: false, reason: 'aborted', usage: { ...zero, cache_read_input_tokens: 100000 } }])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/pings       1 ping \(1 failed\) · input 0 · read 100000 · write 0 · output 0 · \$0\.0100/)
  })

  test('a refused request that billed nothing is retried and never counted', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [{ isAnswered: false, reason: 'api-error', status: 429, error: 'rate_limit', usage: zero }, warm])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    await clock.advance(MIN)
    expect(w.forks.length).toBe(2)
    const card = (await $.command.run(run('cache-tax', ''))).text
    expect(card).toMatch(/pings       1 ping · input 2 · read 200000/)
    expect(card).not.toMatch(/failed/)
  })

  test('a model with no price row counts tokens and shows n/a', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [warm], { model: 'mystery-1' })
    await $.session.start(session)
    await $.turn.complete(turn({ usage: usage({ model: 'mystery-1' }) }))
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/pings       1 ping · input 2 · read 200000 · write 0 · output 1 · n\/a/)
  })

  test('/clear forgets the pings', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [warm])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/pings       1 ping/)
    await $.classic.SessionStart({ source: 'clear' })
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch(/pings       none this session/)
  })

  test('each ping leaves one line in the conversation with its cost and the running total', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [{ read: 200000, write: 0, out: 1 }, { read: 200000, write: 0, out: 5 }])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '6h'))
    await clock.advance(50 * MIN)
    const pingLines = () => w.logs.filter(l => l.startsWith('cache-tax ping #'))
    expect(pingLines()).toEqual(['cache-tax ping #1 ok · claude-sonnet-5-5 · input 2 · read 200000 · write 0 · output 1 · $0.0200 · session 1 so far · $0.0200'])
    await clock.advance(50 * MIN)
    expect(pingLines().at(-1)).toBe('cache-tax ping #2 ok · claude-sonnet-5-5 · input 2 · read 200000 · write 0 · output 5 · $0.0201 · session 2 so far · $0.0401')
  })

  test('a failed ping that billed is logged as failed, and one that billed nothing is not', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [
      { isAnswered: false, reason: 'api-error', status: 429, error: 'rate_limit', usage: zero },
      { isAnswered: false, reason: 'empty-reply', usage: { ...zero, input_tokens: 2, output_tokens: 30, cache_read_input_tokens: 200000 } },
    ])
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    await clock.advance(MIN)
    const lines = w.logs.filter(l => l.startsWith('cache-tax ping #'))
    expect(lines.length).toBe(1)
    expect(lines[0]).toMatch(/^cache-tax ping #1 failed \(empty\) · .* · output 30 · \$0\.0203 · session 1 so far/)
  })

  test('a model with no price row logs n/a', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm], { model: 'mystery-1' })
    await $.session.start(session)
    await $.turn.complete(turn({ usage: usage({ model: 'mystery-1' }) }))
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect(w.logs.at(-1)).toBe('cache-tax ping #1 ok · mystery-1 · input 2 · read 200000 · write 0 · output 1 · n/a · session 1 so far · n/a')
  })

  test('resetForClear empties the log and the tally', async () => {
    const s = freshState()
    s.pings = [{ at: START, status: 'ok', input: 2, read: 200000, write: 0, output: 1, usd: 0.04 }]
    s.pingTally = { ...emptyPingTally(), count: 1, read: 200000, usd: 0.04 }
    resetForClear(s)
    expect(s.pings).toEqual([])
    expect(s.pingTally).toEqual(emptyPingTally())
  })
})
