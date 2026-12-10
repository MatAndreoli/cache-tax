import { PRICES } from './constants'
import type { ForkUsage, Price, State, Ttl } from './types'

export function priceOf(model: string | null, ttl: Ttl): Price | null {
  const m = (model ?? '').toLowerCase().replace(/[\s.]+/g, '-')
  for (const [family, input, write5m, read, output] of PRICES) {
    if (typeof family === 'string' ? !m.includes(family) : !family.test(m)) continue
    return [read, write5m === null ? input : ttl === '5m' ? write5m : input * 2, output, input]
  }
  return null
}

export function coldUsd(s: State): number | null {
  const price = priceOf(s.lastModel, s.ttl)
  return price ? s.ctx * price[1] / 1e6 : null
}

export function warmUsd(s: State): number | null {
  const price = priceOf(s.lastModel, s.ttl)
  return price ? s.ctx * price[0] / 1e6 : null
}

/** Everything a fork bills: the cache read, any cache write, uncached input at the base rate (half the 1h write rate, whatever the TTL), and the output. */
export function pingUsd(u: ForkUsage, price: Price): number {
  return (u.cache_read_input_tokens * price[0] + u.cache_creation_input_tokens * price[1] + u.input_tokens * price[3] + u.output_tokens * price[2]) / 1e6
}

/** The read-only upper bound: pings at the cache-read rate that cost as much as one cold write of the same context. */
export function breakEvenPings(s: State): number | null {
  const price = priceOf(s.lastModel, s.ttl)
  if (!price || s.ctx <= 0) return null
  return Math.floor(price[1] / price[0])
}
