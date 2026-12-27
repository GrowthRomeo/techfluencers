# Creator search

Provider facts were checked against public docs on 2026-12-27. They have not been checked with live keys.

A DevRel or marketing user enters a keyword or a description. The app expands it into weighted keywords, searches every platform the campaign covers, and returns creators who meet the campaign's thresholds.

## Flow

1. **Input.** A keyword goes straight in. A description goes to the configured LLM (Claude, Gemini or OpenAI), which extracts the keywords.
2. **Expand.** If the user wants related keywords, the LLM returns up to 10 highly relevant ones as JSON, each with a priority and a category. The user can edit the list before anything is searched.
3. **Discover.** Each keyword is searched on each platform enabled in the campaign. Higher-priority keywords run first and get more results.
4. **Resolve.** Content results (a video, post or article) are traced to their author. Duplicates are merged.
5. **Enrich.** Followers, engagement and recent posts are fetched for each creator.
6. **Filter and rank.** Campaign thresholds are applied and creators are scored.
7. **Map.** Creators join the master list, linked to every keyword that found them. If the search belongs to an organization, the keywords join it too.

Discovery runs before enrichment because enrichment is the slow, paid step. It only runs on creators that discovery found.

## Keyword JSON

```json
{
  "intent": "Developers who teach building MCP servers",
  "keywords": [
    { "term": "build mcp server", "category": "ai agents", "priority": 95 },
    { "term": "mcp typescript sdk tutorial", "category": "ai agents", "priority": 80 },
    { "term": "vercel ai sdk", "category": "typescript", "priority": 50 }
  ]
}
```

`priority` is 0 to 100, where 100 is an exact match to the user's intent. It sets search order, results requested per keyword, and weight in the final ranking. The response is validated against a schema before it is used.

`category` is the parent keyword. Keywords have two levels: a category holds niche keywords, and a niche keyword has one category.

## Campaign criteria

Every field is optional and set per platform, since 10,000 YouTube subscribers and 10,000 LinkedIn followers mean different things. An empty field is not filtered on.

| Field | Meaning |
|---|---|
| Minimum followers | Followers or subscribers |
| Minimum engagement | Average engagement per post, over the last 10 posts |
| Minimum likes | Average per post, over the last 10 posts |
| Minimum comments | Average per post, over the last 10 posts |
| Publishing frequency | Posts a month |
| Active within | Last post no older than N days |

### When a number is not available

Some platforms do not expose every number. A creator with a missing value goes into a separate "Needs checking" list that names the missing field. They are not silently dropped, and not shown as passing.

## Sources by platform

| Platform | Discover | Enrich |
|---|---|---|
| YouTube | YouTube Data API, or Exa | YouTube Data API |
| LinkedIn | Exa | Bright Data |
| X | Exa | Bright Data |
| Instagram | Exa | Bright Data |
| DEV | Exa | Forem API (reactions, comments, dates; no public follower count found) |
| HackerNoon | Exa | Post dates from the search; no follower count |
| DZone | Exa | Post dates from the search; no follower count |

### Provider constraints

- **Exa finds creators; it does not measure them.** Follower and engagement filters on LinkedIn, X and Instagram need Bright Data or an equivalent.
- **Exa's `category` parameter is marked legacy**, and there is no tweet category in the current list. Searches use the query plus `includeDomains` for each platform.
- **YouTube allows 100 search calls per day by default**, separate from the 10,000 units for other calls. Ten keywords use ten calls, so one key covers about ten full searches a day. Results are cached, and Exa takes over discovery when the limit is reached.
- **Bright Data's X endpoints take a URL or username, not a keyword**, so X discovery goes through Exa.
- **Bright Data discovery and large collections run asynchronously**, so searches are background jobs and results appear as they arrive.

A full run of 10 keywords across 7 platforms is about 70 discovery searches. The app shows the expected call count before starting.

Context.dev, Zyte, Decodo or Bright Data can take Exa's place for discovery.

## Limits that control cost

- Up to 75 profiles per platform are measured in one search.
- A profile measured in the last 7 days is not measured again.
- The same search on the same service is reused for 24 hours.

## Adding a provider

1. Add an entry to `shared/integrations.ts`. The settings page and `.env` support come from it.
2. Add the request in `server/providers/discover.ts` (search), `enrich.ts` (numbers) or `contacts.ts` (email).
3. Add a test with a sample response in `test/`.
