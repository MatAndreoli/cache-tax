import { describe, expect, mock, test, tier } from 'claude-code/testing'
import type { On } from 'claude-code'

import { MIN, START, busy, session, turn, run, world, warm } from './helpers'
import type { ForkAnswer } from './helpers'

tier('user')

const zero = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const refused: ForkAnswer = { isAnswered: false, reason: 'api-error', status: 429, error: 'rate_limit', usage: zero }

/** Records what the mod runs in place of a real player. */
function player(on: On, answer: 'ok' | 'fails' | 'missing' | 'hangs' = 'ok') {
  const runs: string[][] = []
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    if (answer === 'missing') return { deny: 'pw-play not found' }
    if (answer === 'hangs') return new Promise<never>(() => {})
    return { value: { exitCode: answer === 'fails' ? 1 : 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return runs
}

const SOUND = ['pw-play', '/usr/share/sounds/freedesktop/stereo/message.oga']

describe('ping sound', () => {
  test('is on by default', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm])
    const runs = player(on)
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '6h'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
    expect(runs).toEqual([SOUND])
    expect((await $.command.run(run('keepwarm', 'sound'))).text).toMatch(/^ping sound is on/)
  })

  test('on plays it once as a sample, then once per ping, and off silences it', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm, warm, warm])
    const runs = player(on)
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '6h'))
    expect((await $.command.run(run('keepwarm', 'sound on'))).text).toBe('ping sound is on for every session')
    expect(runs).toEqual([SOUND])
    await clock.advance(50 * MIN)
    await clock.advance(50 * MIN)
    expect(runs).toEqual([SOUND, SOUND, SOUND])
    expect((await $.command.run(run('keepwarm', 'sound off'))).text).toBe('ping sound is off for every session')
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(3)
    expect(runs.length).toBe(3)
    expect((await $.command.run(run('keepwarm', 'sound'))).text).toMatch(/^ping sound is off/)
  })

  test('a switch another session flipped counts from the next ping', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const store = new Map<string, unknown>()
    world(on, [warm, warm], { store })
    const runs = player(on)
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '6h'))
    store.set('sound', false)
    await clock.advance(50 * MIN)
    expect(runs.length).toBe(0)
    store.set('sound', true)
    await clock.advance(50 * MIN)
    expect(runs.length).toBe(1)
  })

  test('a failed ping that billed sounds, one that billed nothing does not', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const store = new Map<string, unknown>([['sound', true]])
    const w = world(on, [refused, busy, warm], { store })
    const runs = player(on)
    await $.session.start(session)
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '6h'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
    expect(runs.length).toBe(0)
    await clock.advance(1 * MIN)
    expect(w.forks.length).toBe(2)
    expect(runs.length).toBe(1)
  })

  for (const answer of ['fails', 'missing', 'hangs'] as const) {
    test(`a player that ${answer} does not stop or delay the pings`, async ($, on) => {
      const clock = mock.clock(on, { now: START })
      const store = new Map<string, unknown>([['sound', true]])
      const w = world(on, [warm, warm], { store })
      const runs = player(on, answer)
      await $.session.start(session)
      await $.turn.complete(turn())
      await $.command.run(run('keepwarm', '6h'))
      await clock.advance(50 * MIN)
      await clock.advance(50 * MIN)
      expect(w.forks.length).toBe(2)
      expect(runs.length).toBe(2)
      expect(w.status.at(-1)).toMatch(/ping in 50m · last ping read 200000/)
    })
  }

  for (const answer of ['fails', 'missing'] as const) {
    test(`turning it on says so when the player ${answer}`, async ($, on) => {
      mock.clock(on, { now: START })
      world(on, [])
      player(on, answer)
      await $.session.start(session)
      expect((await $.command.run(run('keepwarm', 'sound on'))).text).toMatch(/^ping sound is on for every session, but nothing played: pw-play/)
    })
  }

  test('an unknown word changes nothing and opens no window', async ($, on) => {
    mock.clock(on, { now: START })
    const store = new Map<string, unknown>()
    world(on, [], { store })
    await $.session.start(session)
    expect((await $.command.run(run('keepwarm', 'sound loud'))).text).toBe('/keepwarm sound takes on or off')
    expect(store.size).toBe(0)
  })
})
