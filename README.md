# myseo

[![CI](https://github.com/balgaly/myseo/actions/workflows/ci.yml/badge.svg)](https://github.com/balgaly/myseo/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 20+](https://img.shields.io/badge/node-%3E%3D20-brightgreen)

**Find what stops Google, AI assistants and visitors from finding your site, and get one prompt your AI coding agent can apply to fix it.**

myseo scans a live page the way Google's crawler, AI crawlers (ChatGPT, Claude, Perplexity) and a real phone see it. It ranks every problem, writes a single fix prompt for Claude Code, Cursor or any AI agent, then rescans to show what got fixed. It runs locally, as an MCP server inside your agent, or weekly in GitHub Actions. No account, no hosted service: optional features use your own API keys.

```text
$ myseo scan https://example.com/

Overall: 71/100
| Google ready | 82 | 3 |   | AI ready | 54 | 2 |   | Speed | 64 | 2 | ...

## Fix prompt (paste into your AI)
1. [AI ready] AI search crawlers allowed
   Found: Blocked in robots.txt: OAI-SearchBot (ChatGPT search), Claude-SearchBot (Claude search).
   Change: Allow these crawlers in robots.txt ...
## Don't break (these already work)
- Page title: "Example: ..."
```

## Features

| Category | What it checks | How |
|---|---|---|
| **Google ready** | Title (including placeholders like "Vite + React"), meta description, one H1, noindex, robots.txt, sitemap, canonical, viewport, language, broken internal links, soft 404s, thin content, favicon, JavaScript errors | Fetches the page before and after JavaScript |
| **AI ready** | robots.txt rules per AI crawler (search vs training), firewalls that turn AI crawlers away, text that only appears after JavaScript, JSON-LD validity and types, Organization/Person entity, Open Graph previews, llms.txt (optional) | robots.txt parser, requests as GPTBot, ClaudeBot and PerplexityBot |
| **Speed** | Performance score, LCP, CLS, INP (real users) or TBT, biggest wins, on phone and laptop | Google PageSpeed Insights API, with local Lighthouse as a fallback |
| **Accessibility** | Contrast, names, alt text, heading order and the rest of axe's rules, plus sideways scroll, tiny text and small tap targets on phones | axe-core in the rendered page |
| **Message** *(optional)* | Says what it is, who it's for, the outcome, the words buyers search, proof, one clear next step, generic headlines | AI review of page text and screenshots |
| **Design** *(optional)* | Main button in view, one focal point, template look, real product shown, phone layout, hierarchy, readability, trust signals | AI review of laptop and phone screenshots |

The AI review runs twice: a reviewer, then a strict editor that drops anything generic or not visible on the page. It also suggests a #1 fix and a rewritten first screen.

More:

- **Rescan and compare**: fixed, still there, newly broken.
- **AI answers**: asks ChatGPT, Claude, Gemini and Perplexity your buyers' questions with web search on, and reports whether they name or cite you, and who they name instead.
- **Google Search Console**: clicks, impressions and position vs the previous 28 days, searches close to the top spots, and searches that rank but get few clicks.
- **Page drafts** for a search you want to win, built only from your site's own content. If an existing page already targets that search, it suggests improving that page instead, so two pages don't compete.
- **Weekly run**: rescans your pages, checks AI answers and Search Console, and writes one report and one prompt per site.

## Install

Requires Node.js 20 or later.

```bash
git clone https://github.com/balgaly/myseo
cd myseo
npm install
npx playwright install chromium
npm link        # optional: makes the `myseo` command available everywhere
```

## Usage

```bash
myseo scan https://yoursite.com/            # report + fix prompt
myseo verify https://yoursite.com/          # rescan after deploying fixes
myseo prompt https://yoursite.com/          # print the last fix prompt again
myseo answers https://yoursite.com/ -q "best tool for X" -q "X alternatives"
myseo ranks sc-domain:yoursite.com          # Search Console report
myseo draft https://yoursite.com/ --query "how to do X"
myseo weekly                                # every site in myseo.config.json
```

Flags: `--no-review` skips the AI review, `--no-speed` skips the speed test, `--json` prints raw results. Scans are saved in `.myseo/` in the current directory (override with `MYSEO_DIR`).

## Use it inside your AI agent (MCP)

**Claude Code**

```bash
claude mcp add myseo -- node /path/to/myseo/src/cli.js mcp
```

**Cursor** (`.cursor/mcp.json`) and other MCP clients

```json
{ "mcpServers": { "myseo": { "command": "node", "args": ["/path/to/myseo/src/cli.js", "mcp"] } } }
```

Then ask in plain words: *"Scan my site with myseo and fix what you can"*, *"Did my fixes work?"*, *"Review my homepage design"*, *"Does ChatGPT recommend me?"*, *"What are my Google ranks?"*

| Tool | What it does |
|---|---|
| `scan_site` | Full scan, report and fix prompt |
| `get_fixes` | Fix prompt from the last scan |
| `verify_fixes` | Rescan and compare |
| `review_page_design` | Screenshots, measurements and text, so your agent reviews message and design itself. No API key needed |
| `check_ai_answers` | Whether AI assistants name you |
| `search_console` | Google ranks and opportunities |
| `draft_page` | Draft a page for a search |
| `latest_weekly_report` | This week's report and prompt |
| `setup_status` | Which optional features are configured |

## Configuration

Copy `myseo.config.example.json` to `myseo.config.json`:

```json
{
  "sites": [
    {
      "url": "https://example.com/",
      "brand": ["Example"],
      "context": "What the business sells, to whom, and what makes it different.",
      "pages": ["/", "/pricing"],
      "gscProperty": "sc-domain:example.com",
      "questions": ["What is the best tool for <what you do>?"]
    }
  ]
}
```

`myseo.config.json` and `.myseo/` are git-ignored.

## API keys (all optional)

Copy `.env.example` and set what you need as environment variables.

| Variable | Turns on |
|---|---|
| `PSI_API_KEY` | Speed tests on Google's servers ([get a free key](https://developers.google.com/speed/docs/insights/v5/get-started)). Without it, Lighthouse runs locally |
| `ANTHROPIC_API_KEY` | Message and design review, page drafts, Claude in the AI-answers check |
| `OPENAI_API_KEY`, `GEMINI_API_KEY`, `PERPLEXITY_API_KEY` | ChatGPT, Gemini and Perplexity in the AI-answers check |
| `GSC_SERVICE_ACCOUNT_FILE` | Google Search Console |

Model names can be changed with `MYSEO_CLAUDE_MODEL`, `MYSEO_OPENAI_MODEL`, `MYSEO_GEMINI_MODEL` and `MYSEO_PERPLEXITY_MODEL`.

### Google Search Console

1. In Google Cloud, create a project, enable the **Google Search Console API**, and create a **service account** with a JSON key.
2. In Search Console, open your property, go to **Settings > Users and permissions > Add user**, and add the service account's email with **Restricted** permission.
3. Set `GSC_SERVICE_ACCOUNT_FILE=/path/to/key.json`, and `gscProperty` in the config (`sc-domain:example.com` for a domain property, or the URL-prefix form `https://example.com/`).

## Weekly checks in GitHub Actions

[`examples/github-actions/weekly.yml`](examples/github-actions/weekly.yml) runs every Monday in a private repository of your own. It rescans your pages, commits the history and opens an issue per site with the report and that week's fix prompt. GitHub emails you the issue. Setup steps are at the top of the file.

## Privacy

myseo reads public pages only and never changes your site. Data leaves your machine only to the services whose keys you set. See [SECURITY.md](SECURITY.md).

## Limitations

- Keyword search volumes and competitor keyword data aren't included, because they need a paid SEO data provider. Search Console covers searches you already appear for.
- No tool can guarantee rankings or that an AI assistant will name you. myseo makes sure nothing on your side stops them, and shows what changed over time.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)
