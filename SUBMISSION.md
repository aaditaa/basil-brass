# Submission checklist

Open every link in a private window before submitting.

| Item | Link |
|---|---|
| Live app (Vercel) | `https://basil-and-brass-rsvp.vercel.app` |
| GitHub repository (public) | `https://github.com/aaditaa/basil-brass` |
| Demo video | `<VIDEO_URL>` |
| Health check | `https://basil-and-brass-rsvp.vercel.app/api/health` |

## Acceptance checklist

- [ ] `npm run build` clean, zero TypeScript errors
- [ ] `npm test` passes, 35+ tests (currently 148)
- [ ] `curl <url>/api/health` returns `ok:true`
- [ ] Bare sample workbook, no replies: 200, all NO_REPLY, headcount 0, VIP escalation
- [ ] Sample workbook + replies: exact host email text
- [ ] Every outbox subject starts with `[EV-01]`
- [ ] With `GEMINI_API_KEY` unset: 200, `ai_used:false`, complete headcount
- [ ] Every section-8 error code reachable with the right code
- [ ] No request returns 500 or an HTML error page
- [ ] Deployed URL opens anonymously in a private window (Vercel Deployment Protection OFF)
- [ ] `/architecture` renders the six-stage map with the review gate marked
- [ ] Repo is public and contains no secrets (`git log -p | grep -i AIza` returns nothing)

## Before you submit

1. Vercel → Settings → Environment Variables: `GEMINI_API_KEY` for Production, then **redeploy**.
2. Vercel → Settings → Deployment Protection: **Vercel Authentication off**.
3. `npm run selftest -- https://basil-and-brass-rsvp.vercel.app` and paste the table into README.md.
