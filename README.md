# BenchPass

BenchPass is a prototype handoff tool for continuing a BioLab.run workflow from an Android phone to a Windows laptop or shared bench PC.

> **Note:** All data and sign-in flows are made up for prototype demonstration.

## Workspace Structure

- `shared/` — Shared TypeScript types, Zod schemas, and demo fixtures
- `relay/` — Node/Express relay server, WebSocket hub, Web Push, and SQLite storage
- `web/` — React + TypeScript + Vite web app (`/phone` and `/laptop` routes)
- `tests/` — Unit, API, and end-to-end tests
- `docs/` — Build plan and reports

## Quick Start

```bash
npm install
npm run verify
```
