import type { EngineInterface } from 'claude-code'
import { TTLS } from './constants'
import type { State, Ttl } from './types'

export const ttlOf = (s: State) => TTLS[s.ttl]
export const pingAfter = (s: State) => TTLS[s.ttl].pingAfter
export const defaultWindow = (s: State) => TTLS[s.ttl].defaultWindow
export const autoWarm = (s: State) => TTLS[s.ttl].autoWarm

export const isTtl = (v: unknown): v is Ttl => v === '5m' || v === '1h'
export const isSet = (v: unknown) => typeof v === 'string' && v !== '' && v !== '0'

/** The main conversation's TTL as Claude Code resolves it, in its own order; null when nothing sets one, and the caller assumes five minutes, the default off a subscription. */
export async function detectTtl($: EngineInterface, rows?: Array<{ key: string; value?: unknown }>): Promise<Ttl | null> {
  try {
    if (isSet(await $.env.get('FORCE_PROMPT_CACHING_5M'))) return '5m'
    const fromEnv = await $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL')
    if (isTtl(fromEnv)) return fromEnv
    const fromSetting = (rows ?? await $.config.list()).find(row => row.key === 'promptCacheTtl')?.value
    if (isTtl(fromSetting)) return fromSetting
    if (isSet(await $.env.get('ENABLE_PROMPT_CACHING_1H'))) return '1h'
  } catch {
    // A host that does not answer leaves the default.
  }
  return null
}

export function ttlSource(s: State): string {
  return s.ttlPinned ? 'set with /cache-tax ttl'
    : s.ttlFound ? 'read from your Claude Code settings'
    : 'assumed, nothing sets one: the default off a subscription; on a subscription run /cache-tax ttl 1h'
}
