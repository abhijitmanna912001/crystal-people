# Crystal People

Lightweight employee performance management for a team of about 20.
Managers submit monthly reviews. Employees see their own history, trends and
manager-approved AI insights.

**Status:** Phase 0 scaffold. No authentication, database or features yet.

## Stack

Next.js (App Router, Cache Components) · React · TypeScript · Tailwind CSS v4 ·
ESLint. Supabase and OpenAI arrive in later phases.

## Run locally

Requires Node.js 24.15.0 or later (Node.js 26 also works). Next.js itself
runs on older versions, but the test tooling (Vitest 5, jsdom 31) does not.

```bash
npm install
npm run dev        # http://localhost:3000
```

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generate route types, then `tsc --noEmit` |
| `npm run check` | Lint and typecheck |
| `npm run check:cache-boundaries` | Fail on caching the architecture does not approve |
| `npm run test:scripts` | Tests for the cache-boundary check |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |

## Environment

Copy `.env.example` to `.env.local` once Supabase is configured. Never commit
real values. The OpenAI key is never stored in this app. It will live only in
Supabase function secrets.

## Docs

- [Folder and rendering conventions](docs/folder-conventions.md)
