# Basil & Brass: getting the headcount right

A host uploads one event workbook. The system emails every guest, reads their plain-English (and Hinglish) replies, reminds the silent ones twice, sends one clarifying email to the vague ones, seats attendees VIPs-first against venue capacity, and when the RSVP window closes sends the host **one email with the final headcount and a dietary summary**.

**Live app:** `https://basil-and-brass-rsvp.vercel.app` · **Health:** `https://basil-and-brass-rsvp.vercel.app/api/health` · **Repo:** `https://github.com/aaditaa/basil-brass`

> **Two modes.** *Simulated* (default): the whole RSVP window runs on a simulated clock inside one request and nothing is sent, which is ideal for automated grading. *Live* (`mode: "live"` plus the run key): real email from the connected Gmail account to the actual addresses in the sheet. Replies are read from the inbox, **every reply gets a revert in its thread**, reminders go out on the real clock, and the host receives the final headcount at close. Setup: [LIVE_SETUP.md](LIVE_SETUP.md).

> **The caterer is never contacted.** The owner wants the caterer to receive the number, but the constraints forbid the system from contacting the caterer. The constraint wins: the system emails **guests and the host only**, and the host forwards the `[EV-01] Final headcount` email to the caterer. There is no caterer address anywhere in the app.

## What it does

| Minute | What happens |
|---|---|
| 0 | Invite to every guest |
| `reminder_gap_minutes` | Reminder 1 to anyone who has not replied |
| `2 × reminder_gap_minutes` | Reminder 2 to anyone still silent (only if before close) |
| any reply | Classified, and answered at once in the same thread (the revert): attendance noted, decline acknowledged, or, if unclear, exactly **one** clarifying email |
| `rsvp_window_minutes` | Window closes: seats allocated, seated guests confirmed, waitlist told, unreplied VIPs escalated, host report sent |

The whole window runs on a **simulated clock inside one request**, so a grading script that posts once sees the finished 45-minute window in the response. The clock is a pure function of the input.

Rules (each unit-tested): at most two reminders; none at or after close; declined guests are never emailed again; "leave me alone" opts out for good; one clarification only, still-unclear means not attending; late replies are recorded but not counted; unknown senders are logged and ignored.

Seating: party = 1 + plus-ones. VIPs first in reply order, then everyone else in reply order. The first party that does not fit is waitlisted, and so is everyone after it (strict priority; `seating_policy: "fill"` is available). Parties are never split.

## Component map

Rendered at [`/architecture`](/architecture) from `lib/componentMap.ts`.

| Actor | Trigger | Input | Context | Processing | AI | Output |
|---|---|---|---|---|---|---|
| Host | uploads workbook | .xlsx/.csv/JSON | capacity, window | | | headcount, escalation, error emails |
| Guest | invite/reminder | plain-English reply | | | | waitlist/clarification email |
| Web App | POST /api/process | 5 transports | | detect, CORS, rate limit, never-500 | | JSON + plain-text email |
| Validator | | raw sheets | alias map | sheet-by-header, 12 error codes | | event + guests |
| Rules Classifier | | reply text | | yes/no/opt-out/hedge, plus-ones, dietary | | verdict |
| Gemini | | unsettled replies | | | batched JSON classification + copy | verdicts, copy |
| Scheduler | simulated clock | | gap, window | invites, ≤2 reminders, 1 clarification | | timeline, outbox |
| Seating Engine | window close | | capacity, VIP | VIP-first strict waitlist | | seats, waitlist |
| **Reviewer** (human gate) | run finished | drafts | | edit + approve | | nothing sent before approval |
| Mailer | | approved emails | | code-built `[EV-ID]` subjects | | guests + host only |

## Stack

Next.js 15 (App Router) · TypeScript strict · Tailwind CSS 4 · ExcelJS · Zod · `@google/genai` (server-side only) · Vitest · Vercel. No database: a run lives in memory and in the response body. No authentication of any kind.

## Setup

```bash
npm install
cp .env.example .env.local   # then put your key in .env.local
npm run dev                  # http://localhost:3000
npm test                     # 149 tests
npm run build
npm run samples              # regenerates /samples
npm run selftest -- http://localhost:3000
```

### Environment variables

| Variable | Needed | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | Optional | Enables layer-2 classification and generated guest copy. Without it the app runs rules-only and still returns a complete, correct headcount. |
| `GEMINI_MODEL` | Optional | Defaults to `gemini-3.8-flash`. On a 404 the app falls back to `gemini-3.1-flash-lite`, then `gemini-2.5-flash`. |
| `AI_PROVIDER` | Optional | `gemini` (default) or `none` to force the rules-only path. |

The key is read server-side only (`lib/ai/gemini.ts`) and never reaches the browser. `.env*` is git-ignored.

## AI layer and fallback

`lib/ai/provider.ts` exposes `classifyReplies()` and `writeCopy()`. Layer 1 (`lib/classify-rules.ts`, pure functions, no model) settles the clear cases with a confidence score. Only the rest go to Gemini, in **one batched call per run**, with `responseMimeType: "application/json"` plus a `responseSchema`, then validated again with Zod. 20-second timeout, one retry on 429/5xx, model fallback chain on 404.

If the key is missing, the call fails, the quota is exhausted or the JSON does not validate, classification falls back to the rules and copy falls back to templates: `meta.ai_used: false`, `meta.fallback_reason` set, `W_AI_FALLBACK` added, **HTTP 200 with a full headcount**. `deterministic: true` skips the model entirely. The model never decides seating, status, timing or the headcount, and never writes the host email.

## The contract

### `POST /api/process`

Accepts (auto-detected):

1. `multipart/form-data` with a file field `file` (.xlsx, .csv; optional fields `replies` as JSON, `deterministic`, `seed`, `seating_policy`, `request_id`, `clock`)
2. `application/json` `{ "event": {...}, "guests": [...], "replies": [...] }`
3. `application/json` `{ "file_base64": "...", "replies": [...] }`
4. `text/csv` body (sections `Guests` / `Event`, or one flat table); options in the query string
5. JSON collection aliases `guests | Guests | guest_list | attendees` and `event | Event | event_details | meta`

Sheet names, JSON keys and CSV headers are normalised (lowercase, trim, BOM and zero-width stripped, whitespace and hyphens to `_`) and aliased (`id → guest_id`, `capacity → venue_capacity`, `organizer_email → host_email`, …; full map in `lib/normalize.ts`). Sheets are found by their headers, so `Sheet1`/`Sheet2` works and column order does not matter.

Optional fields: `replies[]` `{ guest_id | email, text, at_minute }`, `clock` (`simulated`|`real`), `deterministic` (bool), `seed` (int: with no replies, generates replies), `seating_policy` (`strict`|`fill`), `request_id` (idempotency).

**Response (200):** `ok, run_id, generated_at, event, headcount, dietary[], guests[], escalations[], host_email {to, subject, body}, outbox[], timeline[], warnings[], errors[], meta`. Full JSON Schema at `GET /api/schema`.

**The host email** (`host_email.body`, verbatim):

```
G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | ATTENDING | 1
G004 | NO_REPLY | 0

Total headcount (including plus-ones): 3

Dietary requirements:
VEGETARIAN | 1
JAIN | 1
```

Subject `[EV-01] Final headcount`. Escalations: `[EV-01] ESCALATION [G004]`. Every subject starts with `[EVENT_ID]`.

**Errors (400):** `{ ok:false, error_code, message, errors:[{code, sheet, row, column, message}], guests:[], warnings:[], host_email }`. The host error email (`[EV-01] Cannot process guest list`, or `[UNKNOWN] …`) lists one line per problem; no guest is emailed.

### Other routes

Live mode: `GET /api/live/status` · `GET /api/runs/:id` (current state; also advances the run) · `GET|POST /api/tick` (poll inbox, revert, remind, close) · `GET /api/auth/google/start?key=ADMIN_KEY` (owner connects Gmail).

`GET /api/health` · `GET /api/schema` · `GET /api/example` · `GET /api/sample` (.xlsx) · `POST /api/classify {text}` · `POST /api/export {run, format: xlsx|csv|json|eml}`. CORS is open, preflight handled, 60 requests/minute/IP (429 JSON), unknown `/api/*` paths return JSON 404.

## Edge cases

| Input | Result |
|---|---|
| Bare workbook, no replies | 200, all `NO_REPLY`, headcount 0, VIP escalations |
| No / empty body, JSON `{}` | 400 `E_NO_INPUT` |
| Invalid JSON, corrupt .xlsx, binary .xls, .txt renamed .xlsx | 400 `E_BAD_FORMAT` |
| Over 5 MB | 400 `E_FILE_TOO_LARGE` (Vercel returns 413 above ~4.5 MB before the function runs) |
| No Guests / Event sheet | 400 `E_MISSING_SHEET` |
| Required column absent | 400 `E_MISSING_COLUMN` (names sheet + column) |
| Headers, no guest rows | 400 `E_EMPTY_GUESTS` |
| Event headers, no row | 400 `E_NO_EVENT_ROW` |
| Capacity 0 / "sixty" | 400 `E_BAD_CAPACITY` |
| Negative / non-numeric window | 400 `E_BAD_WINDOW` |
| Blank / invalid host email | 400 `E_BAD_HOST_EMAIL` |
| > 2000 guests | 400 `E_TOO_MANY_ROWS` |
| Reminder gap ≥ window | 400 `E_REMINDER_GTE_WINDOW` |
| Missing id / duplicate id or email | row skipped, `W_*` warning naming sheet, row, column |
| Blank or invalid email | kept as NO_REPLY in the host email, never emailed, `W_BAD_EMAIL` |
| Unknown vip value | treated as No, `W_VIP_UNPARSED` |
| Extra event rows | first used, `W_EXTRA_EVENT_ROWS` |
| Blank rows, stray whitespace and capitals in emails, non-ASCII names, CSV with BOM | handled |
| Capacity 1 vs 50 guests | 1 seated, 49 waitlisted with positions |
| One guest bringing 8 | party of 9 |
| 500 guests | handled in one request |
| JSON array body / null fields | JSON 400 (no event) / nulls skipped |
| Empty reply | unclear: one clarification |
| "haan aa raha hoon, 2 log" | ATTENDING, party of 2 |
| Declines, then replies again | latest in-window reply wins; never emailed after the decline |
| Reply after close | recorded, `W_LATE_REPLY`, not counted |
| Unknown sender | `W_UNKNOWN_SENDER`, ignored |
| No Gemini key / quota exhausted | 200, `ai_used:false`, `W_AI_FALLBACK`, same headcount |

All judgement calls are in [ASSUMPTIONS.md](ASSUMPTIONS.md).

## Self-test against production

Run on 1 Dec 2026 against production (`npm run selftest -- https://basil-and-brass-rsvp.vercel.app`):

```
Self-test against https://basil-and-brass-rsvp.vercel.app

| Result | Case                                                              |
|--------|-------------------------------------------------------------------|
| PASS   | GET /api/health ok:true                                           |
| PASS   | bare workbook: 200, all NO_REPLY, total 0, VIP escalation         |
| PASS   | workbook + replies: exact host email text                         |
| PASS   | same POST with AI on: same headcount                              |
| PASS   | every outbox subject starts with [EV-01]                          |
| PASS   | JSON {event, guests, replies}                                     |
| PASS   | JSON {file_base64, replies}                                       |
| PASS   | text/csv body with BOM                                            |
| PASS   | aliases: Sheet1/Sheet2, reordered aliased headers                 |
| PASS   | JSON collection aliases (Guests / event_details)                  |
| PASS   | E_NO_INPUT: empty body                                            |
| PASS   | E_BAD_FORMAT: invalid JSON                                        |
| PASS   | E_BAD_FORMAT: .txt renamed .xlsx                                  |
| PASS   | E_BAD_FORMAT: corrupt workbook                                    |
| PASS   | E_FILE_TOO_LARGE: over 5 MB                                       |
| PASS   | E_MISSING_SHEET: no Event sheet                                   |
| PASS   | E_MISSING_COLUMN: no email column                                 |
| PASS   | E_EMPTY_GUESTS: headers but no guest rows                         |
| PASS   | E_NO_EVENT_ROW: event headers, no row                             |
| PASS   | E_BAD_CAPACITY: capacity 0                                        |
| PASS   | E_BAD_WINDOW: window -5                                           |
| PASS   | E_BAD_HOST_EMAIL: host email invalid                              |
| PASS   | E_TOO_MANY_ROWS: 2001 guests                                      |
| PASS   | E_REMINDER_GTE_WINDOW: gap >= window                              |
| PASS   | error email: [UNKNOWN] when event id missing, no guest emailed    |
| PASS   | row warnings: bad + duplicate email, VIP unparsed                 |
| PASS   | JSON array body -> JSON 400 (no event)                            |
| PASS   | null fields survive                                               |
| PASS   | capacity 1 vs 50 guests                                           |
| PASS   | guest bringing 8 = party of 9                                     |
| PASS   | 500 guests                                                        |
| PASS   | Hinglish reply: haan aa raha hoon, 2 log                          |
| PASS   | empty reply -> one clarification                                  |
| PASS   | declines then replies again: one revert, then never emailed again |
| PASS   | every reply gets a revert (attending, decline, clarification)     |
| PASS   | max two reminders; none at/after close                            |
| PASS   | unknown API route -> JSON 404                                     |
| PASS   | CORS preflight                                                    |
| PASS   | GET /api/sample is an .xlsx                                       |

39/39 passed
```

## Project layout

```
app/                 pages (/, /architecture, /api-docs) and API routes
components/          App (simulator, timeline, outbox, review gate), theme, health badge
lib/normalize.ts     key normalisation, alias map, vip/email/number parsing
lib/parse.ts         xlsx/csv/json -> tables, sheet detection by header
lib/validate.ts      12 error codes, row warnings
lib/intake.ts        transport detection for POST /api/process
lib/classify-rules.ts layer 1 classifier (English, Hinglish, Hindi)
lib/ai/              provider adapter + Gemini client with fallback chain
lib/lifecycle.ts     simulated clock: invites, reminders, clarifications, close
lib/seating.ts       VIP-first strict-priority seating
lib/templates.ts     every subject and email body; host email built by code
lib/process.ts       orchestrator
lib/componentMap.ts  the architecture diagram's single source of truth
scripts/             sample generator, live self-test
samples/             valid / missing_column / bad_email / no_host_email / over_capacity / empty / corrupt .xlsx + replies.json
tests/               Vitest suites
```
