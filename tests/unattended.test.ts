import { describe, expect, mock, test, tier } from 'claude-code/testing'

import { MIN, HOUR, START, session, turn, run, prompt, world, warm } from './helpers'

tier('user')

// A process the editor restored or kept after its tab closed has a window in the store and nobody to answer for it.
describe('a window nobody is using', () => {
  const resumed = { session_id: 'S1', source: 'resume' as const, seconds_since_last_response: 10 * 60, context_tokens: 200000 }

  test('a restored window in a resumed process sends no ping until a person uses it', async ($, on) => {
    const clock = mock.clock(on, { now: 10 * HOUR })
    const w = world(on, [warm, warm], { store: new Map<string, unknown>([['deadline:S1', 13 * HOUR]]) })
    await $.session.start(session)
    await $.classic.SessionStart(resumed)
    await clock.advance(2 * HOUR)
    expect(w.forks.length).toBe(0)
  })

  test('always arms a window at start but sends no ping from a process that never had a turn', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm], { store: new Map<string, unknown>([['always', true]]) })
    await $.session.start(session)
    await $.classic.SessionStart(resumed)
    await clock.advance(3 * HOUR)
    expect(w.forks.length).toBe(0)
  })

  test('a message from a person lets the restored window ping', async ($, on) => {
    const clock = mock.clock(on, { now: 10 * HOUR })
    const w = world(on, [warm], { store: new Map<string, unknown>([['deadline:S1', 13 * HOUR]]) })
    await $.session.start(session)
    await $.classic.SessionStart(resumed)
    await clock.advance(30 * MIN)
    expect(w.forks.length).toBe(0)
    await $.prompt.submit(prompt('hi'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
  })

  test('a prompt nobody sent does not count as a person', async ($, on) => {
    const clock = mock.clock(on, { now: 10 * HOUR })
    const w = world(on, [warm], { store: new Map<string, unknown>([['deadline:S1', 13 * HOUR]]) })
    await $.session.start(session)
    await $.classic.SessionStart(resumed)
    await $.prompt.submit({ text: 'tick', wait: false, origin: { kind: 'scheduled-trigger' } })
    await clock.advance(2 * HOUR)
    expect(w.forks.length).toBe(0)
  })

  test('running /keepwarm counts as a person', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    const w = world(on, [warm])
    await $.session.start(session)
    await $.classic.SessionStart({ ...resumed, session_id: 'S1', seconds_since_last_response: 60 })
    await $.command.run(run('keepwarm', '3h'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
  })
})
