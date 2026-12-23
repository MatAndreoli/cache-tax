import { describe, expect, mock, test, tier } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { MIN, HOUR, START, session, turn, run, prompt, world, warm, FIVE } from './helpers'

tier('user')

describe('cache ttl', () => {
  const card = async ($: Parameters<TestBody>[0]) => (await $.command.run(run('cache-tax', ''))).text ?? ''

  test('is five minutes, said to be assumed, when nothing sets one', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [], { env: {} })
    await $.session.start(session)
    expect(await card($)).toMatch(/cache ttl    5m \(assumed, nothing sets one/)
  })

  test('ENABLE_PROMPT_CACHING_1H asks for the hour', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [], { env: { ENABLE_PROMPT_CACHING_1H: '1' } })
    await $.session.start(session)
    expect(await card($)).toMatch(/cache ttl    1h \(read from your Claude Code settings/)
  })

  test('is read from the environment, the setting and the force switch, in Claude Code\'s order', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [], { env: { CLAUDE_CODE_PROMPT_CACHE_TTL: '5m' } })
    await $.session.start(session)
    expect(await card($)).toMatch(/cache ttl    5m/)
  })

  test('the promptCacheTtl setting counts', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [], { env: {}, ttlSetting: '1h' })
    await $.session.start(session)
    expect(await card($)).toMatch(/cache ttl    1h \(read from/)
  })

  test('FORCE_PROMPT_CACHING_5M beats a one-hour variable', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [], { env: { FORCE_PROMPT_CACHING_5M: '1', CLAUDE_CODE_PROMPT_CACHE_TTL: '1h' } })
    await $.session.start(session)
    expect(await card($)).toMatch(/cache ttl    5m/)
  })

  test('/cache-tax ttl pins one, remembers it, and auto goes back to reading the settings', async ($, on) => {
    mock.clock(on, { now: START })
    const store = new Map<string, unknown>()
    world(on, [], { store })
    await $.session.start(session)
    const r = await $.command.run(run('cache-tax', 'ttl 5m'))
    expect(r.text).toBe('cache ttl 5m: pings every 4m30s, the default window 30m')
    expect(store.get('ttl')).toBe('5m')
    expect(await card($)).toMatch(/cache ttl    5m \(set with \/cache-tax ttl/)
    const back = await $.command.run(run('cache-tax', 'ttl 1h'))
    expect(back.text).toMatch(/^cache ttl 1h: pings every 50m/)
    const auto = await $.command.run(run('cache-tax', 'ttl auto'))
    expect(auto.text).toMatch(/^cache ttl 1h: .*\(read from your Claude Code settings\)/)
    expect(store.has('ttl')).toBe(false)
    expect((await $.command.run(run('cache-tax', 'ttl 10m'))).text).toBe('/cache-tax ttl takes 5m, 1h or auto')
  })

  test('a pinned ttl is restored by the next session', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [], { store: new Map<string, unknown>([['ttl', '5m']]) })
    await $.session.start(session)
    expect(await card($)).toMatch(/cache ttl    5m \(set with/)
  })

  test('at five minutes a ping goes out four and a half minutes after the last request, and the window defaults to half an hour', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm, warm], FIVE)
    await $.session.start(session)
    expect((await $.command.run(run('keepwarm', ''))).text).toMatch(/^keepwarm on for 30m, a ping 4m30s after each idle stretch/)
    await $.turn.complete(turn())
    await clock.advance(4 * MIN)
    expect(w.forks.length).toBe(0)
    await clock.advance(0.5 * MIN)
    expect(w.forks.length).toBe(1)
    expect(w.status.at(-1)).toMatch(/keepwarm 26m left · ping in 4m30s · last ping read 200000/)
    await clock.advance(4.5 * MIN)
    expect(w.forks.length).toBe(2)
  })

  test('at five minutes the cache is cold after five minutes, and the guard prices the write at the five-minute rate', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [], FIVE)
    await $.session.start(session)
    await $.turn.complete(turn())
    await clock.advance(6 * MIN)
    const r = await $.prompt.submit(prompt('recap'))
    expect(r.drop).toMatch(/went cold 1m ago\. Sending this re-writes up to 200,502 tokens at \$2\.5\/MTok = \$0\.5013 \(a warm turn would have cost \$0\.0201\)/)
  })

  test('at five minutes a cache four minutes old is still warm', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [], FIVE)
    await $.session.start(session)
    await $.turn.complete(turn())
    await clock.advance(4 * MIN)
    const r = await $.prompt.submit(prompt('recap'))
    expect(r.drop).toBe(undefined)
  })

  test('at five minutes a ping period is 1m to 4m', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [], FIVE)
    await $.session.start(session)
    expect((await $.command.run(run('keepwarm', '30m every 5m'))).text).toBe('every takes a period from 1m to 4m')
    expect((await $.command.run(run('keepwarm', '30m every 2m'))).text).toMatch(/^keepwarm on for 30m, a ping 2m after/)
  })

  test('changing the ttl under an open window re-arms it at the new period', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm], { store: new Map<string, unknown>() })
    await $.session.start(session)
    await $.command.run(run('keepwarm', '2h'))
    await $.turn.complete(turn())
    await $.command.run(run('cache-tax', 'ttl 5m'))
    await clock.advance(4.5 * MIN)
    expect(w.forks.length).toBe(1)
  })

  test('a one-hour session still prices a write at the one-hour rate', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    world(on, [])
    await $.session.start(session)
    await $.turn.complete(turn())
    await clock.advance(2 * HOUR)
    const r = await $.prompt.submit(prompt('recap'))
    expect(r.drop).toMatch(/at \$4\/MTok = \$0\.8020/)
  })
})
