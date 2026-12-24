import type { EngineInterface } from 'claude-code'
import { KEY_SOUND, PING_SOUND } from './constants'

/** Plays the ping sound through PipeWire's own player, since $.audio.play is silent in a Linux terminal. Returns why nothing played, or null. */
export async function playSound($: EngineInterface): Promise<string | null> {
  try {
    const { exitCode } = await $.process.run(['pw-play', PING_SOUND], { timeoutMs: 5000 })
    return exitCode === 0 ? null : `pw-play exited with ${exitCode}`
  } catch (err) {
    return `pw-play did not run (${err instanceof Error ? err.message : String(err)})`
  }
}

/** On until someone turns it off. */
export async function soundOn($: EngineInterface): Promise<boolean> {
  return (await $.store.get(KEY_SOUND)) !== false
}

/** Sounds a billed ping unless the switch was turned off. The switch is read each time, so another session's change counts from the next ping. Never rejects. */
export async function soundPing($: EngineInterface) {
  if (await soundOn($).catch(() => false)) await playSound($)
}
