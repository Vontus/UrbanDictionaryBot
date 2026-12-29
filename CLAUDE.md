# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Before committing

Always run these before creating a commit. CI (`.github/workflows/ci.yml`) repeats them on every pull request. `main` is protected: changes need a pull request with the `check` job passing, so treat every merge as a production release:

```bash
npm run lint
npm test
npm run build
```

## Commands

```bash
npm run build        # Compile TypeScript to dist/
npm run dev          # Start with nodemon (hot reload, ts-node, inspector on 127.0.0.1:6068)
npm run start        # Run compiled dist/index.js (production mode, requires .env)
npm run lint         # ESLint check
npm run lint:fix     # ESLint auto-fix
npm test             # Run test suite (vitest)
npm run test:watch   # Vitest in watch mode
```

## Environment Setup

Copy `.env.example` to `.env`. The only required variable is `BOT_TOKEN`. All others enable optional features:

| Variable | Purpose |
|---|---|
| `BOT_TOKEN` | **Required.** Telegram bot token from BotFather |
| `BOT_USERNAME` | Required for generating `t.me/<username>?start=…` deep links in inline results |
| `LOG_CHAT_ID` + `ADMIN_ID` | Enables error logging and admin commands in a private Telegram chat |
| `CHANNEL_ID` + `CHANNEL_POST_TIME` | Enables scheduled Word of the Day posts to a channel; `ONSTART` fires immediately on boot |
| `WOTD_ANNOUNCEMENT_TIME` | Preview of next WOTD sent to log chat before posting; `ONSTART` fires immediately on boot |
| `STATS_POST_TIME` | Cron expression to auto-post yesterday's stats to the log chat, plus the weekly summary on Mondays |
| `DATA_PATH` | Directory for persistent storage (default: `./data/`) |
| `CHANNEL_LINK` | URL shown on the inline keyboard "Urban Dictionary Channel" button |
| `MESSAGE_CHARACTER_LIMIT` | Max message length before replacing the definition with a permalink fallback (default: 4096) |

Cron expressions use 6-field format (seconds first): `s m h dom mon dow`.

## Architecture

Single long-running Node.js process. `src/index.ts` creates a `TelegramClient`, a `UdBot`, and a `Poller`, then calls `initChannel`.

**Structure:**

```
src/
├── features/
│   ├── definitions/   # UD API, scraper, html (small helpers over parse5), http (fetch with retry and logging), cache, formatter, keyboards, templates
│   ├── channel/       # WOTD scheduling (croner), sender, queue and history of sent definitions
│   └── stats/         # SQLite store, text reports, date helpers
├── shared/
│   ├── log-context.ts # Tags log lines with the update being handled
│   ├── retry.ts       # isTransientError, isConnectError, describeError, withRetry (backoff)
│   └── telegram/      # TelegramClient (fetch), Poller (getUpdates), router, safe (notifyLogChat, runSafely), types
├── ud-bot.ts          # UdBot: orchestrates handlers, admin commands, stats display
├── bot-command.ts     # Parses /command arg1 arg2 from a Message
├── database.ts        # Opens bot.db, runs its upgrade steps, imports the legacy JSON files
├── config.ts          # zod schema — validates all env vars at startup
├── index.ts           # Entry point
├── wotd-queue.ts      # Command line script to manage the WOTD queue
├── logger.ts          # debug-based logger
├── strings.ts         # User-facing text
└── util.ts            # isArabic
```

**Request flow:** `Poller` calls `getUpdates`, `router.route()` dispatches each update to `UdBot`'s handlers. Messages and inline queries hit `features/definitions/api.ts`, which checks an in-memory `DefinitionCache` (500 terms, 24h), then the UD REST API, then falls back to scraping `urbandictionary.com`.

**Telegram request retries:** `TelegramClient` makes up to 3 quick attempts. If the connection was never established, any method is retried; after that point only methods in `REPEATABLE_METHODS` are, because repeating a send could post a duplicate. `src/index.ts` raises Node's per-address connection timeout from 250ms to 5s so the OS can resend a lost packet.

**Urban Dictionary requests:** the API and the scraper both go through `fetchUd` in `features/definitions/http.ts`. It retries once, quickly, on 5xx and network errors, but not on its own 10s timeout. Failures log the status, duration, headers and start of the body; the query is left out because it holds what the user typed.

**Log ids:** `router.route()` runs each update inside `runWithLogId`, so every line logged while handling it starts with `[u<update_id>]`. Lines without an id come from polling, cron jobs or startup.

**Inline keyboard navigation:** Callback data is `{term}_{position}` compressed with `lz-string` → base64. `parseButtonClick` in `features/definitions/keyboards.ts` splits on the last `_` to get term and position, then re-fetches (hits cache). Navigation wraps cyclically.

**WOTD channel feature:** `features/channel/` — posts the approved word about a current topic that has not expired, else the one dated that day, else the oldest approved undated one, else (empty queue or UD API down) the shortest one on the UD homepage, scraped by `getWotds()`. Definitions already in the `sent_defs` table are skipped, so none is ever repeated. Previews show the word for the next post's date, and the scheduled one warns from a week before the approved words or the special days run out, and when that date has words to review. GIFs are sent as a separate `sendDocument` call. Scheduling via `croner`; wrap every scheduled task in `runSafely`, since an unhandled rejection kills the process. Sends retry transient errors, and the definition is saved only after Telegram confirms the message.

**WOTD queue:** the `wotd_queue` table holds the UD definition number, word, status and optional date, expiry, occasion and GIF; the text is fetched from UD when posting. New words are `pending` and are never posted until the admin approves them with `/review`. A date can have several options: approving one marks the others as `skipped`. A GIF is a link or a Telegram file id, which only works for the bot that received it, so the real review must be done with the production bot. Manage it with the compiled script, which can run while the bot does. It needs `DATA_PATH` and any `BOT_TOKEN`:

```bash
export DATA_PATH=... BOT_TOKEN=unused
node dist/wotd-queue.js add < batch.json   # all or nothing
node dist/wotd-queue.js votes < votes.json # [{ "defId": 1, "up": 120, "down": 8 }]
node dist/wotd-queue.js list
node dist/wotd-queue.js reject "<reason>" <defId>...
node dist/wotd-queue.js remove <defId>...
```

A batch is a JSON list of `{ "defId": 1, "word": "…", "date": "YYYY-MM-DD", "occasion": "…", "expires": "YYYY-MM-DD", "gif": "https://…", "votes": { "up": 120, "down": 8 } }`. The votes are the ones on the website when the batch was prepared, since the API always gives 0. Only `/review` shows them, never the channel. `expires` is the last day to post a word about a current topic, today or tomorrow, as these go before special days. It cannot be combined with `date`. It needs an `occasion` that names the topic, which only the admin sees. Never commit batches, credentials or details of any specific deployment.

**Persistent storage:** `bot.db` in `DATA_PATH`, using the built-in `node:sqlite` (Node 22.13+; still experimental in Node 22). `daily` has one row per date, user and interaction type; `sent_defs` has every definition posted to the channel; `wotd_queue` has the words waiting to be posted. To change the schema, add a step at the end of `steps` in `src/database.ts`; never edit one already released. The first steps import the legacy `stats/YYYY-MM-DD.json` and `channel.json`, which are kept as a backup and no longer updated. To back up the database while the bot runs, copy `bot.db-wal` too.

**Admin commands** (sent by `ADMIN_ID` in `LOG_CHAT_ID` or in a private chat). Every bot in the log chat gets them, so use the private chat to test another bot:

| Command | Behavior |
|---|---|
| `/admin` | Lists these commands by category. They are not published in BotFather, so add new ones to `strings.commands.admin` too |
| `/stats [YYYY-MM-DD]` | Posts stats for the given date (defaults to today), with buttons to switch day or period. The scheduled posts have no buttons |
| `/stats week` / `month` / `year` | Posts the last 7, 30 or 365 complete days, compared with the period before |
| `/wotd` | Sends WOTD preview to the log chat without saving |
| `/wotd ch` / `/wotd channel` | Posts to the configured channel and records the def ID |
| `/wotd <chatId>` | Posts WOTD to an arbitrary chat ID |
| `/review` | Private chat only. Shows each pending word as in the channel, with buttons to approve or reject it, and optionally say why it was rejected, with a button or replying to the question, starting with the first day without a word. The options for a special day are browsed with numbered buttons. Sending a GIF, or a link to one, puts it on that word. Each word replaces the messages of the previous one, and a button goes back to it |
| `/news` | Private chat only. The same for the words about current topics, which `/review` leaves out: choose one for the next post, instead of the word it says, or none |
| `/queue` | Has buttons to open an approved word, to withdraw it or change its GIF. Lists the words of the coming days, until when there are words and special days, and the special days without a word |

## Production dependencies

Only 5 packages ship to production (`npm ci --omit=dev`): `croner`, `debug`, `lz-string`, `parse5`, `zod`.
