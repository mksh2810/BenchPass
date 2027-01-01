# BenchPass: One-Page Brief

**BenchPass** is a prototype phone-to-laptop handoff web app for genomics pipeline runs. All run, sample, and sign-in data in this prototype are made up.

## 1. When a Lab Person Would Use It
A genomics run (`R-0427`) fails while the scientist is at the bench (`Sample 07` failed at step 3, `Call variants`). Instead of walking back to a workstation and searching for the run, sample, and log again:
- **Send to my laptop:** On Android Chrome (`/phone`), they inspect the failed sample log, pick their signed-in laptop (`Bench laptop`), and tap **Send to Bench laptop**. A toast (`"A run is ready to continue"`) or Web Push notification opens `Sample 07` directly on **Batch logs** on that chosen laptop only.
- **Scan to receive (Shared bench PC):** On a shared lab PC (`/laptop` with **Shared PC** mode), they show a one-time 2-minute QR code, scan or enter it on the phone, confirm the 4-digit match code, and continue.

## 2. What It Should Never Show
- **Notifications, toasts, and tab titles:** Never show run codes, sample counts, sample names, patient names, or error messages. Toasts display only `"A run is ready to continue"`; Web Push displays `"BioLab: a run is ready to continue"` with only the opaque handoff ID.
- **Handoff payload (`shared/schema.ts`):** Strictly limited to `{ v: 1, runId, view, sampleRef?, step? }` (max 1 KB). Unknown fields, patient names, labels, errors, cookies, and tokens are rejected.
- **Run screens:** Sample specimen labels (`SPEC-0427-07`) are absent from the DOM until **Hold to reveal** is actively held, and auto-hide on release or window `blur`. **Hide screen** blanks the run page immediately. Signing out or turning off **Shared PC** clears all visible run data.

## 3. Main Platform & Device Limits
- **Browser & OS Push Rules:** Web Push requires explicit user permission, Chrome and Edge require a visible window to subscribe ([MDN `PushManager.subscribe`](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe)), and notifications cannot arrive when the browser is completely closed ([web.dev Push Notifications FAQ](https://web.dev/articles/push-notifications-faq)).
- **HTTPS for Camera:** Mobile camera QR scanning (`html5-qrcode`) requires HTTPS (or `localhost`).
- **Why not a native OS feature:** Apple Handoff requires Apple devices; [Windows Cross-Device Resume](https://learn.microsoft.com/en-us/windows/apps/develop/windows-integration/cross-device-resume) requires Microsoft approval and Windows 11.
- **Device Testing Limit:** I only have an Android phone and a Windows laptop, so **iOS (iPhone/iPad Safari) and macOS/other devices could not be tested**.

## 4. What Is Used & How
- **Frontend (`web/`):** React 19, TypeScript (strict), Vite 8, React Router 7, Tailwind CSS 4, `qrcode.react`, `html5-qrcode`, `IBM Plex Sans` / `IBM Plex Mono`, Service Worker (`sw.js`), Web App Manifest.
- **Relay (`relay/`):** Node.js 26, Express 5, `ws` (authenticated `WS /ws` targeted by device ID), `web-push` (VAPID), built-in `node:sqlite` (atomic single-use claim/cancel, 5-minute handoff expiry, 2-minute QR expiry, rate limiting, `Origin` checks).
- **Contract & Tests (`shared/`, `tests/`):** Zod 4 (`Place.strict()`), Vitest, React Testing Library, Supertest, Playwright.

## Sources
- [BioLab Mobile Web App](https://biolab.run/apps/mobile)
- [MDN: `PushManager.subscribe()`](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe)
- [web.dev: Push Notifications FAQ](https://web.dev/articles/push-notifications-faq)
- [Microsoft Learn: Cross-Device Resume](https://learn.microsoft.com/en-us/windows/apps/develop/windows-integration/cross-device-resume)
- [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
