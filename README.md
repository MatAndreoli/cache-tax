# Cache Tax for Claude Code

**Keep Claude Code's prompt cache warm during breaks.**

Cache Tax is a Claude Code mod that refreshes your prompt cache while you step away and shows the estimated rewrite cost before a cold send. It is a fork of [karanb192/cache-tax](https://github.com/karanb192/cache-tax), the original project.

When the cached prefix expires, even a two-line "give me a recap" makes Claude Code rewrite the whole old context before it answers, and a cache write costs many times a cache read per token. In one 330k-token session the guard estimated **$6.61**; after resending, the reported cache write was **$6.28**. These are API-equivalent costs, not extra subscription charges.

Run `/keepwarm 90m` before a break. Pings cost tokens, so choose a window you expect to return within.

**[Install](#install)** · [How it works](#how-it-works) · [Commands](#commands) · [What it can reach](#what-it-can-reach) · [Cost](#cost-and-the-plan-limit-question) · [Limits](#limits)

## Install

Needs Claude Code 2.1.287 or later and Claude Code left running. Mods are on by default. Pings cost tokens, including uncapped output.

The repo is its own plugin marketplace (`.claude-plugin/marketplace.json`, named `cache-tax-mod`):

```sh
claude plugin marketplace add MatAndreoli/cache-tax
claude plugin install cache-tax@cache-tax-mod
```

Restart Claude Code or run `/reload-plugins` in an open session. In a warm session, run `/keepwarm` to arm the default window.

To uninstall:

```sh
claude plugin uninstall cache-tax@cache-tax-mod
claude plugin marketplace remove cache-tax-mod
```

To update, run:

```sh
claude plugin marketplace update cache-tax-mod
claude plugin update cache-tax@cache-tax-mod
```

A release must bump `version` in both `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`. Background auto-update can fail on a host that needs interactive credentials, so update by hand there.

**Check the main cache lifetime.** When nothing sets it, the mod assumes a five-minute cache, the default off a subscription. Included subscription usage defaults to one hour, so on a subscription run `/cache-tax ttl 1h` or set [`promptCacheTtl`](https://code.claude.com/docs/en/prompt-caching#choose-the-ttl-yourself) to `"1h"`. A 50-minute timer cannot protect a five-minute main cache.

## How it works

**Before a break:** `/keepwarm` arms a bounded window. After the idle period for your cache lifetime (50 minutes for one hour, 4 minutes 30 seconds for five), a timer inside Claude Code sends one tool-less fork over the session's transcript. It reads usage after every ping and stops if reads are zero or writes reach 10% of reads. There is no background transcript-polling loop.

**When you return cold:** for a context of at least 50,000 tokens, the guard drops your ordinary message once when its clock says the cache is cold. It shows the estimated rewrite price. Resend to continue, or `/clear` and start from a note. A prompt no person sent, such as a background task's notification or a scheduled prompt, is sent with the price logged, because nobody is there to resend it.

A detected cold write automatically arms keepwarm (three hours at a one-hour cache, 30 minutes at five minutes; the full default window with `always` on) and prints what it cost. `/cache-tax` shows the current cache estimate, warming window and this session's cold-write tally.

Windows belong to individual sessions. An already-cold session waits for your next turn before pinging. A ping refused by a busy API (429, 529, 5xx) is retried after 1, 2 and 4 minutes while it can still land before the cache goes cold. With `always` on, each of your turns leaves at least a full default window (six hours at a one-hour cache, 30 minutes at five minutes), so any break shorter than that stays warm however long the session runs. `/keepwarm off` cancels the window and clears the always setting.

A window pings only for a process someone is using. A window restored from the store, armed by `always` or carried over a resume sends nothing until a person sends a message, a turn gets a response, or `/keepwarm` runs in that process, so an editor session restored with no one at it spends nothing. When the last client of an editor session detaches (for any reason), or the session ends for any reason but `/clear` and resume, the timer is cancelled and the row says `paused, no client attached`. The window stays stored; a new client, a message or a turn takes the pause off. A session a terminal draws never pauses on a remote client leaving.

### Hear each ping

Every billed ping plays a short sound, so a session left open does not keep spending unnoticed. It is on by default; `/keepwarm sound off` silences it. The switch covers every session, open ones included, from their next ping. It needs Linux with PipeWire's `pw-play` and the freedesktop sound theme; `/keepwarm sound on` plays the sound once and says so if nothing could play. A sound that fails never stops the pings.

### What the pings cost

`/cache-tax` shows one line for the session, `/keepwarm status` adds the last five pings, and each ping also leaves one line in the conversation:

    pings       12 pings (1 failed) · input 24 · read 2400000 · write 0 · output 38 · $0.2404
    50m ago ok · input 2 · read 200000 · write 0 · output 1 · $0.0200

Each figure is the usage the engine reports for the fork. Dollars are estimated from the price table at the model last seen, so a model with no row shows `n/a` while its tokens still count. A ping that billed tokens but did not answer counts as failed; a refused request that billed nothing does not count. The tally lives in memory and `/clear` empties it. It is an estimate for this session, not your invoice.

## Commands

```text
/keepwarm               keep warm for the default window (six hours at a one-hour cache, 30 minutes at five minutes)
/keepwarm 90m           keep warm for a window of your own (also 2h30m, 6h)
/keepwarm always        keep every session warm until a full window after its last turn, remembered across sessions
/keepwarm 6h every 2m   ping every two minutes; a testing knob, from 1m up to one minute below the cache lifetime, forgotten after this window
/keepwarm status        the warming window, next ping, and this session's pings
/keepwarm sound off     silence the sound every ping plays, in every session (sound on brings it back)
/keepwarm off           stop, forget the window, and turn always off
/cache-tax              the card, with the session's ping total
/cache-tax ttl 5m       assume a five-minute main cache (also 1h, or auto to read your Claude Code settings)
/cache-tax guard warn   show the price and send
/cache-tax guard refuse drop a cold send once, the resend goes through (the default)
```

Type the first letter of an argument and the menu offers the rest; Tab takes the highlighted or first row.

The refusal, verbatim:

    cache-tax: the prompt cache went cold 2h00m ago. Sending this re-writes up to 200,502 tokens at $4/MTok = $0.8020 (a warm turn would have cost $0.0201). Send it again to pay it, and keepwarm will then hold the cache for 3h00m. Or /clear and start from a note.

The figure is an upper bound. The context count the engine reports for a resumed session includes the last response's output, and the mod has no separate output count to subtract.

While keepwarm is armed, the terminal, the Desktop Code tab and the VS Code extension show a row above the prompt with the Cache Tax cube. Its lid is green for warm, orange for cold, and grey before the first turn or after compaction. The row also says `warm`, `cold` or `unknown`, so color is never the only signal, and includes the warming window, next ping and last readback. A stopped loop shows a neutral symbol and its reason. `/keepwarm off` or an expired window removes the row. Ghostty and kitty can draw the image; other terminals and the VS Code extension show `[>]`. These states use the same clock as `/cache-tax`; they are estimates, not a live server cache check.

## What it can reach

Validated on Claude Code 2.1.304:

    ❯ ./register.ts hooks: config.set{key=theme}, ui.render{component=AbovePrompt}, session.start, session.end, classic.SessionStart, command.run{command=keepwarm}, command.run{command=cache-tax}, prompt.autocomplete{text=/^\/(keepwarm|cache-tax)\s/}, prompt.submit, turn.step, turn.complete, session.compact
    ❯ ./register.ts calls: $.clock.after (via arm, ping), $.clock.now, $.command.list, $.command.register, $.config.list, $.env.get, $.model.fork (via ping), $.process.run (via playSound), $.session.id (via reseat, seat), $.session.model (via seat), $.session.usage, $.store.delete (via endConversation, prune, startWindow, stop), $.store.get, $.store.set, $.ui.invalidate, $.ui.log, $.ui.resolve, $.ui.status
    ❯ ./register.ts env reads: NO_COLOR, CLAUDE_CODE_ENTRYPOINT, FORCE_PROMPT_CACHING_5M, CLAUDE_CODE_PROMPT_CACHE_TTL, ENABLE_PROMPT_CACHING_1H

Reach L2, drives Claude. Sees every prompt you type, every model request's timing and every answer's token counts.

    Threat model for cache-tax (reach L2, drives Claude)
    1. Reads:    of each prompt, whether it starts with a slash and nothing else (the text is passed on untouched, never kept, never logged); the time; the token counts and model id the engine already holds on turn.complete and on the fork's reply; the resume fields Claude Code computes for settings hooks; the command list; the session id, the session's model and the engine's own context figure and start time, once per conversation the process runs; the reason and session id of a conversation ending under /clear or an in-process resume; each main request's message count; from its own $.store, the keepwarm deadline and the ping period keyed by session id, plus the global always switch, guard mode and ping sound switch
    2. Runs:     one $.model.fork per idle stretch inside a keepwarm window, one per ping period (50 minutes at a one-hour cache, 4 minutes 30 seconds at five, unless the testing knob set it, floor 1 minute), never outside the window, never onto a cache the mod already knows is cold, never after a readback that read nothing or wrote at least a tenth of what it read; unless `/keepwarm sound off`, one local command per billed ping and once at `/keepwarm sound on`, always `pw-play /usr/share/sounds/freedesktop/stereo/message.oga`
    3. Sends:    nothing leaves the machine except the fork, an API request over the session's own transcript with a fixed one-line prompt
    4. Persists: in $.store, the keepwarm deadline and the ping period under this session's id (with always on, rewritten after each turn), and the always switch, the guard mode, the ping sound switch and the cache lifetime pinned with `/cache-tax ttl` for every session; a window that has ended is deleted at stop and at this session's next start, together with the bare keys of a 2.1.0 store; another session's keys are never deleted here, because a read followed by a delete cannot be made atomic against that session renewing its window, so a session that armed keepwarm and never came back leaves two small keys behind; the session's cold-write tally lives in memory and dies with the session
    5. Hostile input: the only text it parses is the argument of its two commands, matched against a duration regex and a few fixed literals (`off`, `always`, `status`, `sound`, `on`, `every`, `ttl`, `guard`, `5m`, `1h`, `auto`, `warn`, `refuse`); of the prompt text only the first non-blank character is inspected, for a slash; while you type, only a draft that starts with `/keepwarm ` or `/cache-tax ` reaches the mod, to complete its argument, and it is never kept; tool results and files never reach a branch; the fork's prompt is a constant, so nothing crafted can be sent through it; a refusal only ever drops the user's own message, and the resend is unconditional; if a hook throws, the engine skips it and the message enters unguarded, with one dim line

## Cost and the plan-limit question

Prices are the table in `hooks/constants.ts` (`PRICES`): the rates per million tokens for input, five-minute cache write, cache read and output, for the Claude models (Fable and Mythos 5 to 5.2, Opus 4 to 5.6, Sonnet 4 to 5.6, Haiku 4.5 and 5.5), GPT-6 Luna and three models that cannot write a cache (DeepSeek V4 Flash, V4.1 Flash, FW GLM 5.3 Flash), which bill a cold send as plain input. Claude rates follow [Anthropic's pricing page](https://platform.claude.com/docs/en/about-claude/pricing) as of 2026-12-22. Haiku 5.5 is priced by prompt length: each request takes the higher rates when its prompt, cache reads and writes included, is over 100,000 tokens. The one-hour write is computed as twice the input. Fast mode and US-only inference cost more than the table says. A model with no row shows `n/a`; add a row to price it.

A ping bills the cache read, its own few uncached tokens at the base rate, and whatever the model says back at the output rate; the displayed ping cost counts all of it. A comeback after the lapse is a write. `/cache-tax` prints a break-even for your model: the number of pings at the read rate that cost as much as one cold write, with the idle time that covers. A real ping costs a little more than a read, so the true break-even sits below that number.

On a subscription the dollars are a yardstick, not the bill, and how a cache read weighs against the 5-hour and weekly limits is not documented. Watch the rate-limit row of your status line during the first window.

## Limits

- Mods require Claude Code 2.1.287+. They are on by default, but local settings, safe mode or organization policy can prevent them from loading. See [mod controls](https://code.claude.com/docs/en/plugins/mods/overview#turn-mods-on-or-off).
- Cache lifetime: the mod follows `FORCE_PROMPT_CACHING_5M`, `CLAUDE_CODE_PROMPT_CACHE_TTL`, `promptCacheTtl` and `ENABLE_PROMPT_CACHING_1H` (Claude Code's own order), or a value pinned with `/cache-tax ttl 5m|1h`; `/cache-tax ttl auto` goes back to reading them. When nothing sets one it assumes five minutes. It then pings every 4 minutes 30 seconds, prices writes at the five-minute rate, and defaults to a one-hour window (30 minutes after a cold write), because a ping every 4 minutes 30 seconds is about thirteen reads an hour. A failed ping cannot be retried inside the one-minute margin, so one busy API response stops the window. The pin only tells the mod what Claude Code does; it changes no setting.
- The 50-minute schedule needs a one-hour main cache. Other billing paths need `promptCacheTtl` set to `"1h"`.
- A ping that reads warm proves the cache was warm then. Prefix changes can invalidate the cache regardless of time; see [Claude Code's cache behavior](https://code.claude.com/docs/en/prompt-caching).
- The refusal's token count is an upper bound: it is the context the engine reports for the last response, which on a resume includes that response's output.
- Context size is the engine's live window figure. A turn's own usage is its responses summed, so it is only the fallback where the host reports no live figure.
- The cold-write tally is per session and in memory; `/clear` empties it.
- Resume fields let the guard check the first ordinary send after resuming. If those fields are absent, the first turn seeds its clock and context.
- On Team and Enterprise accounts a managed plugin seated above this mod handles the classic events and compaction and continues beneath it, so they never reach the mod. It then learns a `/clear` from the session's end, so keepwarm stops and the new conversation gets its own window. A resumed transcript's context comes from the engine's figures with no time of its last response, so from an hour after that transcript's first launch the first message logs what a cold send would cost instead of refusing. A compaction is detected from a request over fewer than half the previous one's messages, so a ping or a send between the compaction and that request still sees the old context.

## Local development

From a local checkout, load it for one session:

```sh
claude --plugin-dir .
```

To keep it installed from a local checkout, add the folder as a marketplace:

```sh
claude plugin marketplace add /path/to/cache-tax
claude plugin install cache-tax@cache-tax-mod
```

Check the manifests with `claude plugin validate .`.

## Prove it on your own session

The mock-clock tests prove the timer, the guard and the scoring, not that a fork hits the main cache. One ping proves that, and it costs a cache read plus the answer. In any warm session:

```text
Reply with one word: ready
/keepwarm 1h every 1m
```

Watch the row above the prompt after a minute. Possible outcomes:

- `last ping read 20000 $0.0100`: the fork's readback; the cache was hit.
- `keepwarm stopped: the ping read ... and wrote ...`: the readback did not meet the warm threshold and the loop stopped.
- `API busy, ping retry 1 of 3`: a 429, 529 or 5xx is being retried; the loop stops if the API is still busy after three retries.
- `nothing to fork yet`: the process has no conversation to fork, as after a restart; the window waits for your next message.

Finish with `/keepwarm off`. This short check establishes a cache read, not retention across the default interval.

## Tests and typecheck

Run from the repository root:

```sh
claude plugin validate .claude-plugin/plugin.json
claude plugin test .
```

The [233 tests](tests) use a mock clock and engine. They cover the guard, keepwarm windows and timers, per-session state, managed plugins above the mod, pricing, the indicator, ping cost tally and fork failures. They check the element tree, not native terminal pixels, and do not validate server-side cache retention.

To typecheck, load this plugin from the repository root to generate declarations in `.claude-plugin/types/` (kept untracked):

```sh
claude --plugin-dir .
```

Then:

```sh
npx -p typescript tsc -p .
```
