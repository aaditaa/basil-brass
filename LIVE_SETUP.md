# Live mode setup: real email through your Gmail

Live mode sends invites from **your Gmail account** to the **actual guest addresses in the workbook**. It reads guests' replies from your inbox, answers every reply in its thread, sends reminders and the clarification on the real clock, and emails the final headcount (and any VIP escalation) to the `host_email` in the sheet when the window closes. There is no dummy or sandbox recipient anywhere in the production path. The caterer is never contacted.

Simulated mode (the default for `POST /api/process`) is unchanged and still sends nothing.

Setup takes about 15 minutes. Do the steps in order.

## 1. Google Cloud OAuth client (about 8 minutes)

1. Go to <https://console.cloud.google.com/>, create a project (for example `basil-brass`) and select it.
2. **APIs & Services → Library**, search **Gmail API**, then **Enable**.
3. **APIs & Services → OAuth consent screen** (on newer consoles: **Google Auth Platform → Branding / Audience**):
   - **User type:** External. **App name:** Basil & Brass RSVP. **Support and developer email:** yours.
   - **Audience → Test users → Add users:** your own Gmail address. Testing mode is fine for this project.
4. **Data access / Scopes**: add `.../auth/gmail.send` and `.../auth/gmail.readonly`.
5. **Credentials → Create credentials → OAuth client ID**:
   - **Application type:** Web application.
   - **Authorized redirect URIs:** add both of these:
     - `https://basil-and-brass-rsvp.vercel.app/api/auth/google/callback`
     - `http://localhost:3000/api/auth/google/callback` (for local testing)
6. Copy the **Client ID** and **Client secret**.

> In Testing mode Google expires refresh tokens after **7 days**. If live sending stops with "token refresh failed", reconnect (step 4 below). Publishing the app removes this limit, but needs Google verification for Gmail scopes, which is not worth it for a class project.

## 2. Database (about 2 minutes)

Live runs last 45+ minutes across many serverless invocations, so their state lives in Postgres.

- **Easiest:** in Vercel go to **Project → Storage → Create Database → Neon** and connect it to the project. That injects `DATABASE_URL` for you.
- **Or:** create a free project at <https://console.neon.tech>, copy its connection string, and set it as `DATABASE_URL`.

The tables (`bb_runs`, `bb_emails`, `bb_inbound`, `bb_settings`) are created automatically on first use.

## 3. Environment variables (Vercel → Settings → Environment Variables → Production)

| Variable | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | from step 1 |
| `GOOGLE_CLIENT_SECRET` | from step 1 |
| `DATABASE_URL` | from step 2 (set automatically by the Neon integration) |
| `ADMIN_KEY` | a long random string you keep to yourself; only used to connect Gmail |
| `LIVE_REQUIRE_KEY` | optional; `true` makes a run key mandatory for live runs (off by default) |
| `LIVE_RUN_KEY` | only used when `LIVE_REQUIRE_KEY=true` |
| `APP_URL` | `https://basil-and-brass-rsvp.vercel.app` (must match the redirect URI exactly) |
| `CRON_SECRET` | optional; if set, `/api/tick` needs `?key=<it>` |
| `MAIL_FROM_NAME` | optional display name, default `Basil & Brass RSVP` |
| `LIVE_MAX_GUESTS` / `LIVE_MAX_RUNS_PER_DAY` | optional caps, default 150 and 10 |
| `GEMINI_API_KEY` | optional, as before |

Generate random keys with `openssl rand -hex 24`. **Redeploy after setting them**, because env vars only apply to new deployments.

For local testing, put the same values in `.env.local`. That file is git-ignored.

## 4. Connect your Gmail (about 1 minute)

Open this URL in your browser:

```
https://basil-and-brass-rsvp.vercel.app/api/auth/google/start?key=<ADMIN_KEY>
```

Choose your Gmail account. Google will warn "Google hasn't verified this app": click **Continue**, because you are the developer and a test user. Allow both permissions. You are redirected to the app and the Live panel shows **Gmail: yo\*\*\*@gmail.com**.

The refresh token is stored in the database, never in the repo and never in the browser. `/api/health` shows `live.mail_connected: true`.

## 5. Keep the clock ticking (about 3 minutes)

Each tick polls your inbox, sends reverts, sends due reminders and closes windows. Ticks come from three places:

- **The open dashboard.** The Live panel polls every 15 seconds, and each poll is a tick.
- **An external pinger (recommended for unattended runs).** Make a free job at <https://cron-job.org> that calls `https://basil-and-brass-rsvp.vercel.app/api/tick` (append `?key=<CRON_SECRET>` if you set one) **every minute**. Vercel's Hobby plan only allows daily cron jobs, so this is the simplest one-minute timer.
- **GitHub Actions backup.** `.github/workflows/tick.yml` calls `/api/tick` every 5 minutes. Set the repository variable `APP_URL`, and the secret `CRON_SECRET` if you use one. GitHub may delay scheduled runs, so treat this only as a backup.

Ticks are idempotent and locked per run, so overlapping callers never double-send.

## 6. Start a live run

**From the site:** upload the workbook, review the preview, and click **Approve & start live run** in the Live panel. The confirm dialog is the approval step. Watch emails and replies arrive in the panel.

**From the API** (this is what the prof's script can call):

```bash
curl -s -F file=@guests.xlsx -F mode=live https://basil-and-brass-rsvp.vercel.app/api/process
curl -s -H "content-type: application/json" \
     -d '{"event":{...},"guests":[...],"mode":"live"}' https://basil-and-brass-rsvp.vercel.app/api/process
```

The response has the usual run shape plus `live.run_id`, `live.closes_at` and `live.status_url`. `GET /api/runs/<run_id>` returns the current state, provisional until the window closes and then final. Each call to it also advances the run.

> **Real addresses only.** A live run is refused (`E_LIVE_DUMMY_ADDRESS`) if the host email or any guest email uses a reserved placeholder domain such as `example.com`, `.test` or `.invalid`, because those can never receive mail. Uploading on the page only builds a preview; nothing is sent until you click **Approve & start live run**.

## What gets sent

| When | To | Email |
|---|---|---|
| minute 0 | every guest with a valid address | invite |
| a guest replies | that guest, in the same thread | **revert**: attendance noted with party size and diet, decline acknowledged, the one clarifying question (if unclear), or "window closed" for late replies |
| `gap`, `2 × gap` (only before close) | guests who have not replied | reminder 1, reminder 2 |
| close | waitlisted guests | waitlist notice with position |
| close | seated guests | seat confirmation |
| close | `host_email` | `[EV-01] ESCALATION [Gxxx]` per silent VIP, then `[EV-01] Final headcount` |
| bad workbook | `host_email` only | `[EV-01] Cannot process guest list` |

**Guards:**
- No reverts to opt-outs.
- After a decline's single revert, the guest is never emailed again.
- A guest whose reply changes nothing gets no revert, which stops reply loops with auto-responders; there are also at most 4 reverts per guest.
- Reminders are never sent after close.
- Every email has an idempotency key, and failed sends are retried up to 3 times.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `E_LIVE_KEY` | Only if you turned on `LIVE_REQUIRE_KEY`: send the key as form field `live_key`, JSON `live_key`, or header `X-Live-Key`. |
| `E_LIVE_DUMMY_ADDRESS` | Replace placeholder addresses (example.com, .test) with real ones. |
| `E_LIVE_NOT_CONNECTED` | Do step 4. If you are past 7 days in Testing mode, reconnect. |
| `E_LIVE_DISABLED` | `DATABASE_URL` is missing on Vercel. |
| `redirect_uri_mismatch` | The URI in Google Cloud must equal `APP_URL` + `/api/auth/google/callback` exactly. |
| No refresh token | Remove the app at <https://myaccount.google.com/permissions> and connect again. |
| Replies not picked up | Make sure something is ticking (step 5). Replies must land in the Gmail **inbox**, not spam or a filtered label. |
