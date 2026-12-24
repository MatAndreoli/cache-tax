import type { PromptAutocompleteInput, PromptAutocompleteSuggestion } from 'claude-code'

/** The drafts the hook is handed: this mod's own commands with an argument begun. Any other draft never reaches the mod. */
export const OWN_COMMAND = /^\/(keepwarm|cache-tax)\s/

const ARGUMENTS: Record<string, [argument: string, description: string][]> = {
  keepwarm: [
    ['30m', 'keep warm for 30 minutes'],
    ['90m', 'keep warm for 90 minutes'],
    ['6h', 'keep warm for six hours'],
    ['always', 'keep every session warm after its last turn'],
    ['sound on', 'play a sound on every ping, in every session'],
    ['sound off', 'silence the pings, in every session'],
    ['status', 'the window, the next ping and what the pings cost'],
    ['off', 'stop, and turn always off'],
  ],
  'cache-tax': [
    ['ttl 5m', 'assume a five-minute main cache'],
    ['ttl 1h', 'assume a one-hour main cache'],
    ['ttl auto', 'read the cache lifetime from your settings'],
    ['guard warn', 'show the price of a cold send and send it'],
    ['guard refuse', 'drop a cold send once with its price'],
  ],
}

/** The rows for the argument at the cursor. One already typed in full gets none, so the menu closes. */
export function suggest(e: PromptAutocompleteInput): PromptAutocompleteSuggestion[] {
  const command = OWN_COMMAND.exec(e.text)?.[1]
  if (!command || e.start <= command.length + 1 || e.text.slice(e.cursor).trim()) return []
  // The words already finished before the token, spaced as the table spells them.
  const before = e.text.slice(command.length + 1, e.start).trim().split(/\s+/).filter(Boolean).map(word => word + ' ').join('')
  const typed = before + e.token
  return (ARGUMENTS[command] ?? [])
    .filter(([argument]) => argument.startsWith(typed) && argument !== typed)
    .map(([argument, description]) => ({ text: argument.slice(before.length), description }))
}
