import { DEFAULT_TTL, TTLS } from './constants'
import type { State } from './types'
import { emptyPingTally } from './ping-log'

export function freshState(): State {
  return {
    hasBand: false, sid: '', deadline: 0, every: TTLS[DEFAULT_TTL].pingAfter, always: false, lastRequestAt: 0, lastModel: null, ctx: 0, compacted: false,
    resumedAt: 0, transcript: 0, guard: 'refuse', ackedAt: 0, coldWritePending: false, misses: [], pending: null, last: null, pings: [], pingTally: emptyPingTally(), stopped: null,
    waitForTurn: false, retries: 0, retryReason: '', gen: 0, tick: 0, offs: 0, turnOffs: null, inFlight: false, attended: false, paused: false, clients: new Set(), localTerminal: false, stepWrites: null, steps: 0, endingSid: '',
    ttl: DEFAULT_TTL, refresh: null, ttlPinned: false, ttlFound: false,
  }
}
