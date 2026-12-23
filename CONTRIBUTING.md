# Contributing to myseo

Thanks for helping. Bug reports, new checks and fixes are all welcome.

## Setup

```bash
git clone https://github.com/balgaly/myseo
cd myseo
npm install
npx playwright install chromium
```

Node 20 or later is required.

## Before you open a pull request

```bash
npm run check   # syntax check of every source file
npm test        # unit tests
node src/cli.js scan https://example.com/ --no-review   # a real run
```

## Project layout

| Path | What it does |
|---|---|
| `src/cli.js` | Command-line entry point |
| `src/mcp.js` | MCP server (tools for AI agents) |
| `src/scan.js` | Runs one page scan and saves it |
| `src/render.js` | Renders the page in Chromium on a laptop and a phone, runs axe |
| `src/checks/` | The checks, one file per category |
| `src/report.js` | Scoring, the Markdown report, the fix prompt, scan comparison |
| `src/review.js` | AI message and design review |
| `src/answers.js` | Whether AI assistants name the site |
| `src/gsc.js` | Google Search Console |
| `src/draft.js` | Page drafts |
| `src/weekly.js` | The weekly run |

## Adding a check

1. Add it to the right file in `src/checks/` using `check(category, id, title, status, detail, fix, weight)`.
2. `status` is `pass`, `warn`, `fail` or `info`. `info` never affects the score.
3. `fix` must be a concrete change someone (or an AI agent) can apply, not general advice.
4. Base the check on a published source (Google Search Central, a crawler's documentation, WCAG) and link it in the pull request.
5. Keep ids stable: scan comparisons match checks by `category:id`.

## Style

- Plain ES modules, no build step.
- Keep dependencies few. Anything that needs an API key must be optional and fail with a clear message.
- User-facing text is plain English with short sentences.

## Reporting bugs

Open an issue using the bug template. Never paste API keys or service-account files.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE) and that you follow the [Code of Conduct](CODE_OF_CONDUCT.md).
