import { describe, expect, mock, test, tier } from 'claude-code/testing'

import { START, session, usage, turn, run, world } from './helpers'

tier('user')

describe('prices', () => {
  // The one-hour cache (the world's default): a write is twice the input, [model id, cold cost of 200k, warm turn, break-even pings].
  for (const [model, cold, warmTurn, pings] of [
    ['claude-haiku-5-5', '0.2000', '0.0100', 20],
    ['claude-sonnet-5-5', '0.8000', '0.0400', 20],
    ['gpt-6-luna', '0.0400', '0.0020', 20],
    // Without a cache write a cold send is plain input.
    ['DeepSeek-V4.1-Flash', '0.0600', '0.0020', 30],
    ['DeepSeek-V4-Flash', '0.0380', '0.0420', 0],
    ['FW-GLM-5.3-Flash', '0.0380', '0.0080', 4],
    ['accounts/fireworks/models/FW-GLM-5.3-Flash', '0.0380', '0.0080', 4],
  ] as const) {
    test(`${model} at 200k tokens is priced from its own row`, async ($, on) => {
      mock.clock(on, { now: START })
      world(on, [], { live: { tokens: 200000 } })
      await $.session.start(session)
      await $.turn.complete(turn({ usage: usage({ model }) }))
      const card = await $.command.run(run('cache-tax', ''))
      expect(card.text).toMatch(`cold cost   $${cold} to re-write it (warm turn $${warmTurn})`)
      expect(card.text).toMatch(`break-even  up to ${pings} pings`)
    })
  }

  // The five-minute cache: the provider's own write column; a model with no write stays at plain input.
  for (const [model, cold] of [
    ['claude-haiku-5-5', '0.1260'],
    ['claude-sonnet-5-5', '0.5000'],
    ['gpt-6-luna', '0.0260'],
    ['DeepSeek-V4.1-Flash', '0.0600'],
  ] as const) {
    test(`${model} at 200k tokens on a five-minute cache writes at the five-minute rate`, async ($, on) => {
      mock.clock(on, { now: START })
      world(on, [], { env: {}, live: { tokens: 200000 } })
      await $.session.start(session)
      await $.turn.complete(turn({ usage: usage({ model }) }))
      expect((await $.command.run(run('cache-tax', ''))).text).toMatch(`cold cost   $${cold} to re-write it`)
    })
  }

  test('a model with no row has no price, and says so', async ($, on) => {
    mock.clock(on, { now: START })
    world(on, [], { live: { tokens: 200000 } })
    await $.session.start(session)
    await $.turn.complete(turn({ usage: usage({ model: 'claude-opus-5' }) }))
    expect((await $.command.run(run('cache-tax', ''))).text).toMatch('cold cost   n/a to re-write it (warm turn n/a)')
  })
})
