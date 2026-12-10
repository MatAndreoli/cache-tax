import { describe, expect, mock, test, tier } from 'claude-code/testing'

import { MIN, START, session, turn, run, prompt, world, warm } from './helpers'

tier('user')

// The editor's chat tab is a client of a process that can outlive it: when the last client leaves, or the session ends, the window must not ping.
describe('a window with nobody to read it', () => {
  const vscode = (clientId: string) => ({ surface: 'vscode' as const, clientId })
  const detach = (clientId: string, reason: 'detach' | 'end' = 'detach') => ({ surface: 'vscode' as const, clientId, reason })

  // The engine's own answer to a client joining or leaving, which nothing beneath the mod gives a test.
  const start = async ($: Parameters<Parameters<typeof test>[1]>[0], on: Parameters<Parameters<typeof test>[1]>[1], answers = [warm, warm], store?: Map<string, unknown>) => {
    const clock = mock.clock(on, { now: START })
    on('session.attach', ($, e) => ({ clientId: e.clientId }))
    on('session.detach', ($, e) => ({ clientId: e.clientId }))
    const w = world(on, answers, store ? { store } : {})
    await $.session.start(session)
    await $.session.attach(vscode('c1'))
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    return { clock, w }
  }

  test('the last client leaving pauses the window, whatever the reason', async ($, on) => {
    const { clock, w } = await start($, on)
    await $.session.detach(detach('c1'))
    await clock.advance(2 * 60 * MIN)
    expect(w.forks.length).toBe(0)
    expect(w.status.at(-1)).toMatch(/paused, no client attached/)
  })

  test('a client attaching again takes the pause off', async ($, on) => {
    const { clock, w } = await start($, on)
    await clock.advance(10 * MIN)
    await $.session.detach(detach('c1'))
    await clock.advance(10 * MIN)
    await $.session.attach(vscode('c2'))
    await clock.advance(30 * MIN)
    expect(w.forks.length).toBe(1)
  })

  test('a message takes the pause off even before a client is seen again', async ($, on) => {
    const { clock, w } = await start($, on)
    await $.session.detach(detach('c1'))
    await clock.advance(10 * MIN)
    await $.prompt.submit(prompt('hi'))
    await clock.advance(40 * MIN)
    expect(w.forks.length).toBe(1)
  })

  test('another client still attached keeps the window pinging', async ($, on) => {
    const { clock, w } = await start($, on)
    await $.session.attach(vscode('c2'))
    await $.session.detach(detach('c1'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
    await $.session.detach(detach('c2'))
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
  })

  test('a session a terminal draws never pauses when a remote client leaves', async ($, on) => {
    const clock = mock.clock(on, { now: START })
    on('session.attach', ($, e) => ({ clientId: e.clientId }))
    on('session.detach', ($, e) => ({ clientId: e.clientId }))
    const w = world(on, [warm])
    await $.session.start({ ...session, surface: 'terminal', isInteractive: true })
    await $.session.attach({ surface: 'mobile', clientId: 'phone' })
    await $.turn.complete(turn())
    await $.command.run(run('keepwarm', '3h'))
    await $.session.detach({ surface: 'mobile', clientId: 'phone', reason: 'detach' })
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
  })

  for (const reason of ['other', 'prompt_input_exit', 'logout'] as const) {
    test(`a session.end for ${reason} cancels the timer and keeps the stored window`, async ($, on) => {
      const store = new Map<string, unknown>()
      const { clock, w } = await start($, on, [warm, warm], store)
      await $.session.end({ reason, sessionId: 'S1', resume: { id: 'S1' } })
      await clock.advance(2 * 60 * MIN)
      expect(w.forks.length).toBe(0)
      expect(store.has('deadline:S1')).toBe(true)
    })
  }

  test('a /clear is not a pause: its window survives with the new conversation', async ($, on) => {
    const { clock, w } = await start($, on, [warm, warm], new Map([['always', true]]))
    await $.classic.SessionStart({ source: 'clear' })
    await $.turn.complete(turn())
    await clock.advance(50 * MIN)
    expect(w.forks.length).toBe(1)
  })
})
