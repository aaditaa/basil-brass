# Assumptions and judgement calls

Where the brief was ambiguous, these are the choices the system makes. Each one is implemented in code and, where it affects the headcount, covered by a test.

## Scope

1. **The original brief was not available while building.** The build follows the build prompt (sections 1-16), which summarises the brief. If the full brief contradicts anything here, the brief wins and this file should be updated.
2. **The caterer is never contacted.** The owner wants the caterer to get the number, but the constraints forbid the system from sending it. The constraint wins: the host receives `[EV-01] Final headcount` and forwards it. The app has no caterer address field at all.
3. **The final paragraph of the brief is cut off mid-sentence.** We assume it says that a bad file means no guest is ever emailed and the host gets one error email naming each problem by sheet, row and column. That is what the app does.
4. **Two modes.** Simulated (default) builds every email into `outbox[]` and delivers nothing. Live (`mode: "live"` or `clock: "real"`, plus the run key) sends real email from the host's own Gmail via OAuth to the actual addresses in the workbook. There is no dummy or sandbox recipient: if Gmail is not connected, live runs are refused. The test suite uses an in-memory mailer that cannot be selected on a deployment.
4a. **Every guest reply gets a revert** (the prof's requirement), sent at once in the reply's thread. An ATTENDING reply gets "noted: party of N, diet X", and an updated reply gets an updated note. A DECLINED reply gets one acknowledgement, and after it the guest is never emailed again. An UNCLEAR reply's revert *is* the single clarifying email. A late reply gets one "RSVPs have closed" note. **Opt-outs get no revert** (the brief: never emailed again). A reply that changes nothing ("thanks", a repeated "yes") gets no revert, so an auto-responder cannot start a loop, and a guest can trigger at most 4 reverts.
4b. **Seated guests get a confirmation at close**, because the acknowledgement on receipt promises one.
4c. **Live runs need no key**, at the owner's request, in keeping with the brief's "no auth". The approval step is the confirm dialog in the UI. Guardrails that stay on: real addresses only (`E_LIVE_DUMMY_ADDRESS`), at most 150 emailable guests per run (`LIVE_MAX_GUESTS`), and 10 runs per 24 hours (`LIVE_MAX_RUNS_PER_DAY`). Gmail's own sending limit (about 500 recipients a day for a personal account) also applies. Setting `LIVE_REQUIRE_KEY=true` with `LIVE_RUN_KEY` makes the key mandatory again. Connecting Gmail always needs `ADMIN_KEY`.
4d. **Clock in live mode:** sheet minutes are real minutes from the moment the run starts. Reply minute = arrival time in Gmail minus start time. A reminder that could not go out before close (no tick in time) is skipped, never sent late.
4e. **Matching replies:** a reply belongs to the guest whose email thread it is in. Failing that, it is matched by sender address against runs that had started when it arrived (newest first). Mail matching neither is ignored and never answered. Bounces (mailer-daemon) are ignored. Quoted history and signatures are stripped before classification.

## Timing (simulated clock)

5. The whole RSVP window runs inside one request. Minute 0 is the upload. The clock is a pure function of the input.
6. Reminder *k* (k = 1, 2) is sent at minute `k × reminder_gap_minutes` **only if that minute is strictly before** `rsvp_window_minutes`. At most two reminders, ever.
7. Replies arriving at the same minute as a reminder are processed **before** that reminder, so a guest who replies at minute 15 is not reminded at minute 15.
8. A reply with `at_minute` **equal** to the window close is on time; `at_minute > rsvp_window_minutes` is late (`W_LATE_REPLY`, recorded, not counted).
9. A reply with no `at_minute` is treated as arriving at minute 1, kept in array order. `"90 min"` reads as 90. Negative minutes become 0. Key names may be camelCase (`atMinute`, `rsvpWindowMinutes`).
10. `clock: "real"` is accepted and stamps every timeline entry and email with a wall-clock time (`at`, `scheduled_for`), but no background scheduler is deployed; the run is still computed in one request. Nothing is graded on real-time mode.

## Understanding replies

11. **Latest clear in-window reply wins.** A guest who declines and later says yes is ATTENDING. **Seat priority is the order of the guest's first reply** (minute, then position among replies in that minute, then sheet order), so a "maybe" at minute 10 that is confirmed at minute 22 keeps its minute-10 place.
12. **A declined guest is never emailed again** after the one revert to their decline (no reminder, no clarification, no waitlist mail). If they later reply that they will attend, they are back on the list and get the normal revert and confirmation. A non-committal reply after a decline ("No" then "maybe") leaves them DECLINED.
13. **Opt-out is permanent for email** (no further mail of any kind) and counts as DECLINED. If an opted-out guest later replies clearly, that reply still updates attendance, but they are never emailed again.
14. **Unclear replies:** the first unclear reply gets exactly one clarifying email, sent at the minute the reply arrived (if before close). A second unclear reply, or no reply to the clarification, means **not attending, reported as DECLINED** (the four allowed statuses have no UNCLEAR). An unclear reply arriving at the close minute cannot be clarified and is DECLINED.
15. A follow-up with no attendance signal after a clear answer ("Thanks!", "Noted", "No dietary requirements", an empty message) does not undo that answer; if it carries dietary information ("also, I'm vegetarian") the dietary needs are updated. Only a genuine hedge ("actually, maybe") reopens the question.
16. An **empty-string reply** counts as an unclear reply (it gets the one clarification).
17. "Maybe", "let me check", "probably", "depends", "shayad", "pata nahi" are UNCLEAR, never ATTENDING.
18. Plus-ones are clamped to 0-10 (`W_PLUS_ONES_CLAMPED`). Unspecified plural companions ("bringing my kids") count as 2 and are sent to the model when one is configured.
19. **Dietary counts are per attending party, once per code.** "Bringing my wife, she's vegetarian" counts VEGETARIAN 1. Only seated (ATTENDING) parties are counted. NONE is never printed.

## Seating

20. **Strict priority** (default, `seating_policy: "strict"`): VIPs first in reply order, then everyone else in reply order; the first party that does not fit is waitlisted **and so is everyone after it**, even if a later smaller party would fit. `seating_policy: "fill"` lets later smaller parties take remaining seats. Ties in reply minute are broken by Guests-sheet order.
21. A party is never split. A party larger than the whole venue is waitlisted with `W_CAPACITY_EXCEEDED`.
22. Waitlisted guests are emailed at close with their position (unless they opted out). WAITLISTED guests count 0.
23. A VIP who never replied is NO_REPLY, not counted, and escalated to the host at close. A VIP who replied unclearly is DECLINED, not escalated (they did reply).

## Input

24. **Required columns:** Guests: `guest_id`, `name`, `email`. Event: `event_id`, `venue_capacity`, `host_email`, `reminder_gap_minutes`, `rsvp_window_minutes`. `event_name` defaults to the event id. A missing `vip` column means nobody is VIP (`W_VIP_UNPARSED` with no row).
25. A blank `event_id` value is `E_MISSING_COLUMN` and the error email subject is `[UNKNOWN] Cannot process guest list`.
26. A row with a missing guest_id, duplicate id or duplicate email is **skipped** (it cannot be addressed, or would be double-emailed) and named in a warning. A row with a **blank or invalid email stays on the list** (`W_BAD_EMAIL`): it appears in the host email as NO_REPLY (and is escalated if VIP) but is never emailed. A missing name is taken from first/last name columns, else the email local part. Negated dietary words ("not vegetarian", "no allergies") are not counted.
27. Guest ids are matched case-insensitively; emails are trimmed and lower-cased; `Name <a@b.com>` and `mailto:` forms are accepted.
28. `venue_capacity` must be a whole number 1-100,000 (`"60"` and `60.0` are fine; `"sixty"` is `E_BAD_CAPACITY`). Windows may be fractional minutes but must be positive.
29. **CSV** can carry both tables either as sections (a line reading `Guests`, its table, a line reading `Event`, its table) or as one flat table with event columns filled on the first row. Delimiter (`,` `;` tab `|`) is auto-detected. Options for a CSV body go in the query string (`?deterministic=true`).
30. **Legacy binary `.xls`** (Excel 97-2003) is rejected with `E_BAD_FORMAT` and a "re-save as .xlsx" message: the stack forbids SheetJS and ExcelJS cannot read BIFF. A `.xls` that is really text (tab-delimited export) is parsed as CSV.
31. A JSON body that is an **array** is read as the guest list (it has no event, so it returns `E_MISSING_SHEET` naming the Event sheet). A one-element array wrapping a full body is unwrapped.
32. The event may be given as key/value rows (`event_id | EV-01` down a column) as well as a header row.
33. **Upload size on Vercel:** the platform rejects request bodies over ~4.5 MB before the function runs, so a 5 MB+ upload to the deployed URL gets Vercel's `413` rather than our `E_FILE_TOO_LARGE` JSON. Locally and for anything that reaches the function, `E_FILE_TOO_LARGE` is returned.

## AI

34. The model only classifies replies and writes guest-facing body copy. Subjects, facts (positions, deadlines), the host email, escalations and error emails are always code-built.
35. One classification call per run, batching every reply the rules could not settle. One copy call per event, cached in memory.
36. On any AI failure (no key, 401/403, 429 after one retry, 5xx after one retry, timeout, invalid JSON, schema mismatch), classification falls back to the rules, copy falls back to templates, `meta.ai_used` is false, `meta.fallback_reason` says why, `W_AI_FALLBACK` is added, and the response is still HTTP 200 with a complete headcount.
37. `deterministic: true` skips the model entirely; `meta.fallback_reason` is `"deterministic_mode"` and no `W_AI_FALLBACK` warning is added (it is intentional).
38. Unexpected server errors are returned as HTTP 400 JSON with `error_code: "E_INTERNAL"` so no request ever returns 500.
