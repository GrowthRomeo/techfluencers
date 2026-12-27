# Techfluencers

Influencer management for developer tool companies. TypeScript, Hono, React, Postgres (PGlite locally).

- `npm run dev` runs everything; `npm run typecheck`, `npm test`, `npm run build && npm run smoke` check it.
- Every capability is an action in `server/actions/`. Adding one there exposes it to the interface, `/api/actions/<name>` and MCP. Give it the lowest scope that fits: `read`, `write`, `send` (email leaves the app) or `admin`.
- Campaigns and projects belong to one organization. Creators and keywords are global and linked to organizations.
- Money is stored in cents. Metrics are running totals: the latest value counts, never the sum over time.
- Encrypt contact details, keys, message text and contract terms with `vault.seal`. Never log or return a saved key.
- Unknown numbers stay `null` and show as "not known". Do not turn them into 0.
- SQL must work on both PGlite and hosted Postgres. Always use parameters.
- An error the user can fix uses `AppError` with an `action` that links to the right page.
- Schema changes are new entries in `MIGRATIONS`.
