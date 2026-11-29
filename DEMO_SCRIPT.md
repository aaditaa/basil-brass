# Demo script (3 minutes)

Record at 1440×900, browser zoom 110%, dark mode on. Have the live URL open in a private window, and a terminal with `npm run selftest -- <url>` ready.

| Time | Shot | Narration |
|---|---|---|
| 0:00-0:20 | Title card, then the home page | "Basil & Brass runs client dinners of 40 to 120 guests in Pune. Today an executive emails the list and chases people by hand, and the headcount is wrong about one event in three. Each miss costs ₹40,000 to ₹60,000 in over-catering." |
| 0:20-0:35 | Click **Download sample .xlsx**, open it briefly: Guests and Event sheets | "The host uploads one workbook: guests with a VIP flag, and the event: capacity 60, reminders every 15 minutes, a 45-minute RSVP window." |
| 0:35-0:50 | Click **Load sample event**. Point at the headcount tiles and the AI line | "One click runs the whole 45-minute window on a simulated clock and returns in about a second. Gemini reads the replies the rules can't settle; the rules handle the clear ones." |
| 0:50-1:20 | Scroll to the reply simulator. Point at: "Yes, bringing my wife, she's vegetarian", "maybe", "Please stop emailing me", "haan aa raha hoon, 2 log" | "These are the guests' replies in plain English, and Hinglish. A plus-one takes two seats. 'Maybe' is not a yes. 'Stop emailing me' opts the guest out for good." |
| 1:20-1:45 | Timeline: INVITES_SENT, REMINDER_1_SENT at 15, CLARIFICATION_SENT for G003, REMINDER_2_SENT at 30, WINDOW_CLOSED at 45 | "Silent guests get two reminders and never a third. The 'maybe' got exactly one clarifying email, and G003 answered: Jain food, just her. G007 stayed vague, so she is counted as not attending." |
| 1:45-2:00 | The red **Escalations** box: `[EV-01] ESCALATION [G004]` | "Vikram is a VIP and never replied. He is not in the headcount, and the host is told immediately to decide." |
| 2:00-2:20 | Drag the **capacity** slider down to 5 | "If the venue shrinks, seating re-runs instantly in the browser. VIPs first, then reply order, parties never split; everyone who doesn't fit is told plainly they're waitlisted." Drag back to 60. |
| 2:20-2:35 | Host email panel: monospace body, click **Approve & send**, then outbox drafts flip to sent | "This is the email the host gets, byte for byte, built by code and never by the model. Nothing is sent until the host approves. The system never contacts the caterer; the host forwards this." |
| 2:35-2:50 | **Deliberate bad input:** Upload tab → `samples/no_host_email.xlsx` | "A broken file is stopped. E_BAD_HOST_EMAIL names the sheet, row and column, no guest is emailed, and the host gets an error email instead." |
| 2:50-3:00 | Terminal: `npm run selftest -- <url>` scrolling to `38/38 passed`; then /architecture | "Thirty-eight edge cases against the live deployment, all passing, including the fallback with no API key. The component map shows where the human review gate sits." |

Backup shots if time allows: the Paste JSON tab, the .eml opening in Mail, `/api-docs`.
