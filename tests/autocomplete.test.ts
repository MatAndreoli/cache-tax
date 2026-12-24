import { describe, expect, test, tier } from 'claude-code/testing'

import { OWN_COMMAND, suggest } from '../hooks/autocomplete'

tier('user')

/** What the menu would offer with the cursor at the end of `text`. */
const offered = (text: string, cursor = text.length) => {
  const token = /\S*$/.exec(text.slice(0, cursor))![0]
  return suggest({ text, cursor, token, start: cursor - token.length }).map(row => row.text)
}

describe('argument autocomplete', () => {
  test('offers the arguments that start with what was typed', () => {
    expect(offered('/keepwarm s')).toEqual(['sound on', 'sound off', 'status'])
    expect(offered('/keepwarm a')).toEqual(['always'])
    expect(offered('/keepwarm 9')).toEqual(['90m'])
    expect(offered('/cache-tax g')).toEqual(['guard warn', 'guard refuse'])
    expect(offered('/cache-tax t')).toEqual(['ttl 5m', 'ttl 1h', 'ttl auto'])
  })

  test('the second word offers only what follows the first', () => {
    expect(offered('/keepwarm sound o')).toEqual(['on', 'off'])
    expect(offered('/keepwarm  sound  of')).toEqual(['off'])
    expect(offered('/cache-tax ttl a')).toEqual(['auto'])
    expect(offered('/keepwarm always o')).toEqual([])
  })

  test('a finished argument offers nothing, so Enter runs it', () => {
    for (const text of ['/keepwarm sound on', '/keepwarm off', '/cache-tax ttl 5m']) expect(offered(text)).toEqual([])
  })

  test('nothing is offered on the command name, in the middle of a line, or for another command', () => {
    expect(offered('/keepwarm')).toEqual([])
    expect(offered('/keepwarm s 90m', 11)).toEqual([])
    expect(offered('/keepwarmer s')).toEqual([])
    expect(offered('please /keepwarm s')).toEqual([])
  })

  test('the filter lets through only this mod\'s own commands', () => {
    expect(OWN_COMMAND.test('/keepwarm s')).toBe(true)
    expect(OWN_COMMAND.test('/cache-tax ttl 1')).toBe(true)
    for (const text of ['/keepwarm', '/keepwarmer s', 'my secret', 'see /keepwarm s']) expect(OWN_COMMAND.test(text)).toBe(false)
  })

  test('every row says what it does', () => {
    for (const text of ['/keepwarm s', '/cache-tax t']) {
      const token = text.slice(-1)
      for (const row of suggest({ text, cursor: text.length, token, start: text.length - 1 })) expect(row.description).toBeTruthy()
    }
  })
})
