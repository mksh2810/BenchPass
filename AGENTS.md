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
