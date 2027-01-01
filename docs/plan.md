# BioLab.run Handoff prototype: build plan

Prepared for Mohit · 31 December 2026

## What we are building

Build **BenchPass**: you look at a run on your Android phone, and continue at the same run, sample and step on a Windows laptop. It is BioLab’s own kind of handoff, built with React and our own relay server, without Apple Handoff or Windows Resume.

It has two flows:

| Flow | For | How it works |
| --- | --- | --- |
| Send to my laptop | Your own laptop | Tap **Continue on laptop**; a Windows notification or in-app banner opens the place |
| Scan to receive | A shared bench PC | The PC shows a QR code; you scan it and confirm on the phone |

The phone app is an installable web app. [BioLab’s mobile page](https://biolab.run/apps/mobile) already offers Android users a web app, one codebase is lighter on a low-end laptop, and no emulator is needed.

The code should be production quality. Real use would still need BioLab’s sign-in, data and security review.

## When a lab person uses it

A run fails while they are at the bench. They find the failed sample on the phone, walk to a laptop and continue there without searching again. BioLab’s page already suggests opening a failed run on the web for a closer look.

## Scope

| Must have | Stretch, only after all tests pass |
| --- | --- |
| Runs list, run summary, sample list, step detail | Sample tube QR scanning |
| Send to my laptop, with banner | Loads tab and alert list |
| Web Push notification | Mock lock-screen alert |
| Scan to receive on a shared PC | Reviewer-only protocol inspector |
| Masked labels, Hide now button | Split-screen demo page |

Demo data: run R-0427 with 24 samples (6 done, 13 running, 4 queued, 1 failed). Sample 07 failed at step 3. All of it is made up.

## Privacy: what stays hidden

Assume a colleague or visitor can see both screens.

| Surface | May show | Never shows |
| --- | --- | --- |
| Windows notification, banner, tab title | “BioLab: a run is ready to continue” | Run code, counts, samples, patients, errors |
| Phone send and confirm screens | Target browser and a 4-digit match code | Patient names |
| Handoff data, links, logs | Opaque IDs, view, step, expiry | Names, barcodes, results, tokens, file codes |
| Run page after sign-in | Run code, status, counts, “Sample 07” | Real labels until Reveal is held; patient names at all |

Rules:

- A sent handoff lasts 5 minutes. A receive QR lasts 2 minutes. Both work once.
- The phone and laptop must be signed in as the same user. A QR code alone grants nothing.
- Handoff never carries a password, cookie or token.
- Never turn on notifications on a shared PC. It signs out after 5 idle minutes.
- Reveal ends on release or when the window loses focus. **Hide now** blanks the run page.
- A web page cannot reliably detect onlookers, so masked is the default.

**Two-second glance:** one icon, one line, one button. After Continue, the page header shows `R-0427 · 1 failed · Sample 07, step 3`, with status as an icon and a word.

## Architecture

```
Android web app --HTTPS--> relay (Node) --Web Push--> Windows notification
                              |  |
                              |  +--WebSocket--> open laptop tab
                              +<---redeem once---- Continue
```

| Part | Choice |
| --- | --- |
| Both screens | React, TypeScript, Vite, React Router, Tailwind |
| Phone routes | `/phone`, installable, camera for QR |
| Laptop routes | `/laptop`, service worker for notifications |
| Relay | Node, Express, `ws`, `web-push`, SQLite |
| Data rules | Zod schema shared by all three |
| QR | `html5-qrcode` to scan, `qrcode.react` to show |
| Tests | Vitest, React Testing Library, Supertest, Playwright |

The relay is a separate server, not a Vite dev-server plugin, so the built app works the same way as development. In the demo it also serves the built web app.

```
benchpass/
  web/src/phone  web/src/laptop  web/src/shared  web/public/sw.js
  relay/src      relay/data (not committed)
  shared/        schema.ts  fixtures.ts
  tests/         unit  api  e2e
  docs/          plan.md  one-page.md  test-report.md  privacy.md  production.md
  AGENTS.md      README.md
```

### Handoff data

```ts
export const Place = z.object({
  v: z.literal(1),
  runId: z.string().regex(/^R-\d{4}$/),
  view: z.enum(["summary", "samples", "step"]),
  sampleRef: z.string().regex(/^s\d{2}$/).optional(),
  step: z.number().int().min(1).max(20).optional(),
}).strict();
```

Unknown fields are rejected, and requests over 1 KB are refused. The server adds the ID, owner and expiry. A strict list of allowed fields protects better than searching text for names.

States: `PENDING`, then exactly one of `CLAIMED`, `CANCELLED` or `EXPIRED`. Claiming must be a single database update, so two laptops cannot both succeed.

### API

| Call | Does |
| --- | --- |
| `POST /api/login`, `/api/logout` | Demo session cookie |
| `POST /api/push/subscribe` | Marks this as my laptop |
| `GET`, `DELETE /api/devices` | Lists and removes my laptops |
| `POST /api/handoff` | Creates a handoff and notifies my laptops |
| `POST /api/receive` | Shared PC gets a one-time QR code |
| `POST /api/receive/:code/send` | Phone sends a place to that PC only |
| `POST /api/handoff/:id/redeem` | Returns the place once |
| `DELETE /api/handoff/:id` | Cancels it |
| `WS /ws` | Live banner and expiry events |

## Set up on your laptop and phone

1. Install Node LTS, Git, [Antigravity](https://antigravity.google/download) and `cloudflared`.
2. Build the web app and start the relay on one port, for example 3000.
3. On the laptop, open `http://localhost:3000/laptop` in Chrome or Edge.
4. The phone camera needs HTTPS. Run `cloudflared tunnel --url http://localhost:3000` and open the printed address with `/phone` on the phone.
5. Add that address to the relay’s allowed origins.

The [quick tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) address is public and changes each time. Use made-up data only and stop it after use. It does not support server-sent events, which is why live updates use WebSocket.

## Build it in Antigravity

Copy this plan into `docs/plan.md`. Put the following in `AGENTS.md`:

```
Project: BenchPass. Made-up data only. Targets: Android Chrome, Windows Chrome/Edge.
- Read docs/plan.md before each task.
- TypeScript strict. No `any`.
- Handoff data is defined only in shared/schema.ts. Never add names, labels, errors or tokens.
- Never log request bodies, payloads, cookies or keys.
- Secrets stay in .env. Commit only .env.example.
- Never call BioLab servers or use their logo.
- Pin versions. Ask before adding a dependency.
- Run `npm run verify` after each task and report the real output.
- Never write a test result you did not run.
```

For each milestone, type `/plan`, paste the prompt, read the plan, approve, check the gate, then commit.

| Step | Prompt | Gate before moving on |
| --- | --- | --- |
| 1 Scaffold | “Create the folders in docs/plan.md as an npm workspace with strict TypeScript, lint, tests and a verify script.” | `npm run verify` passes |
| 2 Contract | “Write the strict schema and fixtures for 3 runs. Test extra, missing and oversized fields.” | Bad data is rejected |
| 3 Relay | “Write API tests first, then login, handoff, redeem and cancel with SQLite, expiry, single use, rate limits and origin checks.” | Replay and wrong-user tests pass |
| 4 Screens | “Build the phone and laptop run screens with masked labels, hold to reveal and Hide now.” | Looks right at phone and laptop widths |
| 5 Send | “Connect Continue on laptop to a WebSocket banner and restore the exact place.” | Works on your real phone |
| 6 Shared PC | “Add the receive QR, phone scanning, a matching 4-digit confirmation and idle sign-out.” | Expired, reused and other-user codes fail |
| 7 Notify | “Add a service worker and VAPID Web Push with fixed text and only the handoff ID. Keep the banner as fallback.” | Notification appears with the tab closed |
| 8 Install and polish | “Add the manifest, offline and error states, keyboard and screen-reader support.” | All states are readable |
| 9 Review | “Review the code against AGENTS.md and docs/plan.md. List gaps with file and line. Do not fix yet.” | You have decided on every gap |

Read the schema, login, redeem and logging code yourself. If a step fails twice, give the agent the exact error and ask for the cause before a fix.

## Testing

`npm run verify` runs the type check, lint, unit and API tests, build and end-to-end tests.

| Level | What to test | Passes when |
| --- | --- | --- |
| Unit | Schema and expiry, with a fake clock | Bad and expired data fail |
| API | Reuse, two claims at once, other user, rate limit | Only one valid claim succeeds |
| Privacy | Search payloads, logs and notification text for fixture names | No match |
| Component | Masking, reveal, Hide now | Hidden text is absent from the page until reveal |
| End to end | Two browser sessions: send and scan-code flows | Sample 07, step 3 is restored |
| Errors | Offline, relay down, permission blocked, expired | Clear message and a way forward |
| Real devices | Android phone with Windows laptop, Chrome and Edge | 5 successes in a row per browser |
| Speed | Tap to banner, timed 10 times | Target: under 2 seconds |
| Glance | Show the notification for 2 seconds to 5 people | At least 4 know what to do |

In end-to-end tests, submit the QR code text directly. Test the camera and Windows notification by hand.

## Reports to hand over

Write each report from evidence, not memory. Ask Antigravity to draft it from the repository and saved test output, then check every line.

| File | Contents | How to make it |
| --- | --- | --- |
| `README.md` | Setup, demo login, both flows, limits | Follow it from a fresh clone |
| `docs/one-page.pdf` | The three answers the brief asks for | Use the draft below; export to PDF |
| `docs/test-report.md` | Date, commit, devices, results, failures, screenshots | Save `verify` output, then add manual results |
| `docs/privacy.md` | What is stored, sent, shown, and remaining risks | Check against schema, logs and screens |
| `docs/production.md` | Work BioLab must do | List below |
| `docs/demo.mp4` | One-minute recording | Script below |

Test report prompt: “Draft docs/test-report.md from the saved output in docs/evidence. One row per test: expected, actual, pass or fail, evidence file. Mark anything without evidence NOT RUN.”

### Draft one-page brief

**BenchPass: continue on laptop**

**When to use it.** You find a failed sample on your phone at the bench and want to investigate on a laptop. Send it to your own laptop, or scan the code on a shared PC, and continue at the same step.

**What it never shows.** Notifications say only that a run is ready. Patient names are never sent. Sample labels, results, errors, tokens and file codes are not in the handoff. Labels stay masked until you hold Reveal.

**Main platform limit.** Notifications need the user’s permission, [Chrome and Edge require them to be visible](https://developer.mozilla.org/docs/Web/API/PushManager/subscribe), and nothing arrives while [the browser is completely closed](https://web.dev/articles/push-notifications-faq). The phone camera needs HTTPS.

**Why not a platform feature.** Apple Handoff needs Apple devices. [Windows Resume](https://learn.microsoft.com/en-us/windows/apps/develop/windows-integration/cross-device-resume) needs Microsoft’s approval and Windows 11.

**Not real yet.** Data and sign-in are made up, and nothing connects to BioLab’s systems.

### Recording

Mirror the phone with `scrcpy` (needs USB debugging) and record the screen with OBS or Snipping Tool.

| Time | Show |
| --- | --- |
| 0–8 s | The problem: a failed run at the bench |
| 8–20 s | Phone: open Sample 07, step 3, tap Continue on laptop |
| 20–32 s | Windows notification, click, same place |
| 32–42 s | Hold to reveal, release, Hide now |
| 42–52 s | Shared PC: scan, match code, confirm |
| 52–60 s | A reused code fails; say the data is made up |

### Before you send it

- [ ] Fresh clone runs by following the README
- [ ] No `.env`, key, token or database is committed
- [ ] Every claim in the reports has evidence
- [ ] Recording shows no personal notifications or tabs
- [ ] Tunnel is stopped and USB debugging is off

### Work needed for real use

- BioLab sign-in, with access checked on every redeem.
- Stable HTTPS hosting, managed database and secret storage.
- Audit log without payloads, monitoring and a security review.
- Testing on managed lab PCs, where policy may block notifications.

## Schedule

A rough guess of nine working days. If short of time, drop stretch items first, then notifications.

| Day | Milestones |
| --- | --- |
| 1 | Read sources, sketch screens, step 1 |
| 2 | Steps 2 and 3 |
| 3 | Step 4 |
| 4 | Step 5 |
| 5 | Step 6 |
| 6 | Step 7 |
| 7 | Steps 8 and 9 |
| 8 | Full testing and fixes |
| 9 | Reports and recording |

One thing to confirm with whoever set the task: BenchPass is our own design, while the brief also asks you to learn a modern Android or iPhone feature.
