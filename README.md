# Techfluencers

Open source influencer management for developer tool companies. Find technical creators, agree prices, run campaigns and see what each one returned.

- **Find creators** from a keyword or a description, across YouTube, LinkedIn, X, Instagram, DEV, HackerNoon and DZone.
- **Keep one creator list** with followers, engagement, posting frequency, contacts, usual rates and keywords. Search, group, import and export it.
- **Run campaigns** with projects, deliverables, contracts, payments, results and ROI. Choose platforms and metrics for each campaign, and add more later.
- **Work for several companies.** Each organization has its own campaigns and projects. Creators and keywords are shared, so you can see every campaign and price a creator has had.
- **Write to creators** through Gmail, Outlook or SMTP. You check every email before it goes.
- **Use it from Claude Code** or your own scripts, through MCP and an HTTP API.

It runs on your own computer or your own cloud account. There is no Techfluencers service, and it sends no usage data.

## Start

You need [Node.js](https://nodejs.org) 22.22 or later.

```bash
npm install && npm run build && npm start
```

Open http://localhost:4141 and create your account. The database is built in, so there is nothing else to install. To look around first, choose **Look around with sample data**.

Everything the project needs stays in its own folder, including its own copy of Node. Your data is in `~/.techfluencers`.

### Double-click app

```bash
npm run package
```

This makes an app in `release/` for the system you run it on, with Node included. The app opens in your browser; choose **Quit the app** in the menu to close it. It is not signed with a paid developer certificate, so macOS and Windows warn the first time someone else opens it.

## Keys

Add keys in **Settings**. Start with two:

| Need | Choose one |
|---|---|
| AI, for keywords | Claude, OpenAI or Gemini |
| Web search | Exa (recommended), Context.dev, Zyte, Decodo or Bright Data |

Then add what you need: **YouTube** for channel numbers, **Bright Data** for LinkedIn, X and Instagram numbers, and **Apollo, RocketReach or Hunter** for email addresses. DEV and GitHub work without a key. When something needs a key you have not added, the app says so and links to the right setting.

Claude uses `claude-opus-5-6` by default, which needs 30-day data retention on your Anthropic account. You can pick another model in Settings.

## How it fits together

```
Master lists:   creators <-> keywords (category > niche)
                   |            |
Organization:   creators     keywords     campaigns > projects
                   |                          |
                   +---- stage, price --------+---- deliverables, contracts, payments, results
```

A creator can have many keywords and a keyword many creators. Adding a creator to a campaign also adds them, and their keywords, to that organization. [How search works](docs/creator-search.md).

## Claude Code and the API

In **Settings, Claude and API**, create a token and copy the command shown. It looks like this:

```bash
claude mcp add --transport http techfluencers http://localhost:4141/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

The same actions work over HTTP. Every action and its input is listed at `/api/actions`.

```bash
curl http://localhost:4141/api/actions/creators.list -H "Authorization: Bearer YOUR_TOKEN" -H "Content-Type: application/json" -d '{"q":"mcp","min_followers":5000}'
```

A token can read, read and change, or also send email. No token can read saved keys or change settings.

## Security

- API keys, creators' emails and phone numbers, email text and contract terms are encrypted with AES-256-GCM.
- On your computer, the key comes from your password and is only in memory while you are signed in. A copied disk does not reveal them.
- Names, public numbers, prices and notes are **not** encrypted, so they can be searched. Turn on FileVault or BitLocker.
- Two-factor sign-in is optional on your computer and required when hosted.
- Save the recovery key you get at setup. Without it, a forgotten password means losing the encrypted data.

Report problems as described in [SECURITY.md](SECURITY.md).

## Hosting

Use any host that runs containers, plus any Postgres database. [Hosting guide](docs/hosting.md) for Docker, Google Cloud, AWS, Azure, DigitalOcean and Vercel.

Firebase and DynamoDB are not supported: campaigns, prices and results rely on relational queries. On those clouds, use their Postgres service.

## Using it responsibly

You are responsible for following each platform's terms, and privacy and email rules such as GDPR and CAN-SPAM. Mark a creator **Do not contact** and the app blocks emails to them.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). You can use, change, share and sell it. Keep the license notice with any copy.
