# BenchPass

BenchPass is a prototype phone-to-laptop handoff web app for genomics pipeline runs. You inspect a failed sample on your Android phone at the bench, send it to a chosen Windows laptop (or scan a Shared Bench PC QR code), and continue at the exact sample on **Batch logs**.

> **Made-up data only:** All runs, samples, logs, and demo sign-in flows are synthetic. BenchPass never calls BioLab servers or uses BioLab's logo.

## Tech Stack
- **Web (`web/`):** React 19, TypeScript (strict), Vite 8, React Router 7, Tailwind CSS 4, `qrcode.react` (Shared PC QR generation), `html5-qrcode` (phone camera QR & tube scanning), Service Worker (`web/public/sw.js`), Web App Manifest.
- **Relay (`relay/`):** Node.js 26, Express 5, `ws` (device-targeted `WS /ws` live toast), `web-push` (VAPID Web Push with `{ id }` payload only), built-in `node:sqlite` (atomic single-use claim/cancel, 5-minute handoff expiry, 2-minute QR expiry, rate limiting, `Origin` checks).
- **Contract & Tests (`shared/`, `tests/`):** Zod 4 (`Place.strict()`, 1 KB max payload), Vitest, React Testing Library, Supertest, Playwright.

## Quick Start
```bash
npm install
npm run verify
npm run start --workspace=@benchpass/relay
```
- **Laptop:** `http://localhost:3000/laptop`
- **Phone:** `http://localhost:3000/phone`
- `/` redirects to `/laptop`.

For phone camera testing over HTTPS, expose port `3000` with `cloudflared tunnel --url http://localhost:3000` and add the printed origin to `ALLOWED_ORIGINS` in `.env` (copy `.env.example` to `.env`).

---

## Pages & Views

### Phone (`/phone`)
When signed out, all runs and sample data stay hidden behind a sign-in gate. Once signed in, the mobile view provides five sections:
- **Runs:** 4-step handoff wizard (`1. Runs` → `2. Samples` → `3. Log` → `4. Laptop`). Shows active/offline laptops with nothing preselected, names the target button (`Send to <Laptop>`), and omits `Repeat run` on the phone. Also includes **Scan shared PC** (`Use camera` or code paste) with 4-digit match-code confirmation.
- **Loads:** Synthetic instrument deck status (`Plate P-0427-A`, `Reagent Kit R-19`, `Flowcell FC-88`).
- **Alerts:** Run failure and instrument warnings (tapping **Inspect and hand off** on `R-0427 Sample 07 failed` jumps straight to `Sample 07`'s log).
- **Scan:** Sample tube label scanner (`Use camera` or manual entry such as `s07` / `SPEC-0427-07`) that opens the matching sample log ready to hand off.
- **Files:** Shared run output files (`R-0427_qc_summary.tsv`, `s07_call_variants.stderr.log`, `R-0428_align_metrics.json`).

### Laptop (`/laptop`)
- **Signed-out & Waiting Gates:** Nothing from any run is shown until you sign in, and no run opens on `/laptop` until a handoff is sent from `/phone` and accepted.
- **Fixed `210px` Sidebar:**
  - **Get started:** Quick-start overview for both handoff flows.
  - **Workspaces:** Synthetic lab workspaces (`Clinical Exome Lab`, `RNA-Seq Core`, `Amplicon Validation`).
  - **Pipelines:** Synthetic 4-stage pipelines (`germline-wes v2.4`, `rnaseq-quant v1.9`, `amplicon-var v3.1`).
  - **Jobs:** Run investigation workspace once a handoff is accepted, featuring the 4-stage progress strip (`QC`, `Align`, `Call variants`, `Annotate`), 3 summary cards (`23 succeeded`, `1 failed`, `Finished with failures`), **Continued from your phone** & **What to do next** cards, **Repeat run** confirmation, and underline tabs (**Steps**, **Files**, **Inputs**, **Tasks**, **Cost**, **Batch logs**).
  - **Reports:** Summary reports for handed-off runs.
  - **Recent runs:** Pinned at the bottom of the sidebar for runs received in the current session.
- **Floating Shared PC Pill:** Bottom-left toggle (`Shared PC: Off` / `Shared PC: On`) that enables 2-minute one-time receive QR codes, disables Web Push notifications, enforces 5-minute idle sign-out, and clears visible runs when turned off.
- **Privacy & Theme Controls:** **Hold to reveal** (shows specimen labels only while held; auto-hides on window `blur`), **Hide screen** (blanks the run page until **Resume**), and Dark/Light theme toggle.

---

## Step-by-Step: How to Use the App

### Flow 1: Send to My Laptop
1. Open `http://localhost:3000/laptop` on your laptop and sign in with a demo username (for example, `alex`). The laptop displays **Ready on Bench laptop** and registers as **Active now**.
2. Open `http://localhost:3000/phone` on your phone (or a second browser tab) and sign in with the **same** username (`alex`).
3. On `/phone`, go through **Runs** → select `R-0427` → select `Sample 07` (or jump from **Alerts** / **Scan**) to view the failed `Call variants` log, then tap **Choose laptop**.
4. Select `Bench laptop` and tap **Send to Bench laptop**.
5. On `/laptop`, a bottom-right toast appears: **"A run is ready to continue"**. Click **Continue** to redeem the one-time handoff and open `Sample 07` directly on **Batch logs**.
6. Inspect the logs, switch to the **Steps** tab (24 samples × 4 stages with `Sample 07` first), or click **Repeat run** → **Confirm repeat** to repeat from the failed step.

### Flow 2: Scan to Receive on a Shared Bench PC
1. Sign in on `/laptop` and click the bottom-left **Shared PC** pill to switch it to **Shared PC: On**.
2. Click **Show receive QR** to display a 2-minute one-time QR code and a 4-digit match code.
3. On `/phone` (signed in as the same user), navigate to **4. Laptop** → **Scan shared PC**, scan the QR code (or paste the code and tap **Check**), verify the 4-digit match code matches the PC, and tap **Confirm and send**.
4. Click **Continue** on the shared PC toast. Turning **Shared PC** off, signing out, or leaving the shared PC idle for 5 minutes clears all visible run data.

---

## Device & Platform Limits
- Built and verified for Android Chrome and Windows Chrome/Edge; **iOS and other devices could not be tested** because only an Android phone and a Windows laptop are available.
- See [docs/one-page.md](file:///c:/Users/mohit/Downloads/BioLab.run%20Task/docs/one-page.md), [docs/test-report.md](file:///c:/Users/mohit/Downloads/BioLab.run%20Task/docs/test-report.md), [docs/privacy.md](file:///c:/Users/mohit/Downloads/BioLab.run%20Task/docs/privacy.md), and [docs/production.md](file:///c:/Users/mohit/Downloads/BioLab.run%20Task/docs/production.md).
