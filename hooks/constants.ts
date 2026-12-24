import type { Ttl } from './types'

/** What a session assumes until something sets the cache lifetime: the default off a subscription. */
export const DEFAULT_TTL: Ttl = '5m'

export const MIN_PING_MS = 60 * 1000
export const REFRESH_MS = 5 * 1000
export const MAX_RETRIES = 3
export const TTLS: Record<Ttl, { ms: number; pingAfter: number; defaultWindow: number; autoWarm: number }> = {
  '1h': { ms: 60 * 60 * 1000, pingAfter: 50 * 60 * 1000, defaultWindow: 6 * 60 * 60 * 1000, autoWarm: 3 * 60 * 60 * 1000 },
  '5m': { ms: 5 * 60 * 1000, pingAfter: 4.5 * 60 * 1000, defaultWindow: 30 * 60 * 1000, autoWarm: 30 * 60 * 1000 },
}
export const BIG_TOKENS = 50000
/** A ping is warm when its cache write stays under this share of its read; at or over it the prefix broke. */
export const WARM_WRITE_RATIO = 0.1
/** A turn paid a cold write when it wrote at least this share of the previous context, and that context was over this many tokens. */
export const COLD_WRITE_SHARE = 0.5
export const COLD_WRITE_MIN_CTX = 20000
export const PING_PROMPT = 'Reply with the single word: warm'
export const KEY_DEADLINE = 'deadline'
export const KEY_EVERY = 'every'
export const KEY_GUARD = 'guard'
export const KEY_ALWAYS = 'always'
export const KEY_TTL = 'ttl'
export const KEY_SOUND = 'sound'
/** What a ping plays unless /keepwarm sound is off: a short sound of the freedesktop theme. */
export const PING_SOUND = '/usr/share/sounds/freedesktop/stereo/message.oga'

// Prompts no person sent, so nobody could send them again after a refusal. Every
// other origin, including sdk, unclassified and the owner's own Slack or channel
// messages, may carry a person's words and keeps the guard.
export const UNATTENDED = new Set(['task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'coordinator', 'observer', 'observer-activity'])

// $ per million tokens at the provider: [input, cache write for five minutes, cache read, output], and for a model priced by prompt length
// the rates a request over that many prompt tokens (uncached + cache read + cache write) takes instead. The write is null for a model
// that cannot write a cache (its prompt caching is automatic), which then bills a cold send as plain input. A one-hour write is twice
// the input. Claude rows: platform.claude.com/docs/en/about-claude/pricing, checked 2026-12-22; fast mode and US-only inference are not priced.
// More specific families first: a model id takes the first row it matches, after the lowercasing and the dot-to-dash rewrite in priceOf.
export type Rates = [input: number, write5m: number | null, read: number, output: number]
export type PriceRow = [family: string | RegExp, ...rates: Rates, long?: { over: number; rates: Rates }]

/** Matches a version by its own name, so a later point release with no row of its own says n/a rather than take this one's price. */
const version = (name: string) => new RegExp(`${name}(?!-\\d(?!\\d))`)

export const PRICES: PriceRow[] = [
  [version('(fable|mythos)-5-2'), 8, 10, 0.2, 40],
  [version('(fable|mythos)-5-1'), 10, 12.5, 0.25, 50],
  [version('(fable|mythos)-5'), 10, 12.5, 1, 50],
  [version('opus-5-6'), 4, 5, 0.2, 20],
  [version('opus-5-5'), 4, 5, 0.2, 20],
  [version('opus-5'), 5, 6.25, 0.5, 25],
  [/opus-4-[5-8]/, 5, 6.25, 0.5, 25],
  [version('opus-4(-1)?'), 15, 18.75, 1.5, 75],
  [version('sonnet-5-6'), 2, 2.5, 0.1, 10],
  [version('sonnet-5-5'), 2, 2.5, 0.1, 10],
  [version('sonnet-5'), 2, 2.5, 0.2, 10],
  [/sonnet-4/, 3, 3.75, 0.3, 15],
  [version('haiku-5-5'), 0.1, 0.125, 0.01, 0.5, { over: 100000, rates: [0.5, 0.625, 0.05, 2.5] }],
  [version('haiku-4-5'), 1, 1.25, 0.1, 5],
  ['deepseek-v4-1-flash', 0.3, null, 0.01, 1.2],
  ['deepseek-v4-flash', 0.19, null, 0.21, 0.51],
  ['fw-glm-5-3-flash', 0.19, null, 0.04, 0.63],
  ['gpt-6-luna', 0.1, 0.13, 0.01, 0.5],
]

/** The most recent pings kept for /keepwarm status; the tally covers all of them. */
export const PING_LOG = 5
