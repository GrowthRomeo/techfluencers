# Contributing

```bash
npm install && npm run dev
```

Open http://localhost:5173. The interface and server reload when you save. Use `DATA_DIR=./data/dev npm run dev` to keep test data away from your own.

Before opening a pull request:

```bash
npm run typecheck && npm test && npm run build && npm run smoke
```

Tests never call real services. Provider replies are simulated in `test/helpers.ts`.

## Where things are

| Path | What it holds |
|---|---|
| `server/actions/` | Everything the app can do. One action is available in the interface, the API and MCP |
| `server/providers/` | Calls to outside services |
| `server/pipeline.ts` | Background creator search |
| `server/schema.ts` | Database migrations. Add a new one; never edit one that has been released |
| `server/vault.ts` | Encryption |
| `shared/` | Platforms, metrics, integrations and matching rules |
| `web/src/` | The React interface |
