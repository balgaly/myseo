// MCP server: lets Claude Code, Cursor or any MCP client scan, fix and re-check
// your site. Runs locally over stdio; no account and no hosted service.
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { scanPage } from './scan.js';
import { fixPrompt, markdownReport, compare, compareMarkdown, score } from './report.js';
import { listScans, loadScan, DATA_DIR } from './store.js';
import { checkAiAnswers, answersMarkdown } from './answers.js';
import { searchConsoleReport, gscMarkdown } from './gsc.js';
import { draftPage } from './draft.js';
import { loadConfig, siteFor } from './config.js';
import { availableProviders } from './llm.js';
import { createRequire } from 'node:module';

const { version } = createRequire(import.meta.url)('../package.json');

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const fail = (err) => ({ content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true });
const norm = (u) => (/^https?:\/\//.test(u) ? u : `https://${u}`);

export async function startMcp() {
  const server = new McpServer({ name: 'myseo', version });
  const cfg = loadConfig();

  server.registerTool('scan_site', {
    title: 'Scan a page',
    description: 'Scan a live web page for problems that stop Google, AI assistants (ChatGPT, Claude, Perplexity) and visitors: indexing, robots.txt, AI crawler access, JavaScript-only content, structured data, speed (PageSpeed/Lighthouse), accessibility (axe). Returns the score, the problems ranked, and a fix prompt. Takes 1-3 minutes.',
    inputSchema: { url: z.string().describe('Page URL, e.g. https://example.com/'), ai_review: z.boolean().optional().describe('Run the message/design AI review via the Anthropic API (needs ANTHROPIC_API_KEY). Default: on when the key is set.') },
  }, async ({ url, ai_review }) => {
    try {
      const site = siteFor(cfg, norm(url));
      const scan = await scanPage(norm(url), { review: ai_review ?? 'auto', context: site?.context || '' });
      return text(`${markdownReport(scan)}\n\n---\nFIX PROMPT (apply these in the code):\n\n${fixPrompt(scan)}\n\nScreenshots: ${scan.dir}`);
    } catch (e) { return fail(e); }
  });

  server.registerTool('get_fixes', {
    title: 'Get the fixes from the last scan',
    description: 'Return the fix prompt from the most recent scan of a page, without scanning again.',
    inputSchema: { url: z.string() },
  }, async ({ url }) => {
    const f = listScans(norm(url)).at(-1);
    if (!f) return text('No scan of this page yet. Run scan_site first.');
    return text(fixPrompt(loadScan(f)));
  });

  server.registerTool('verify_fixes', {
    title: 'Check whether fixes worked',
    description: 'Rescan the live page and compare with the previous scan: what is fixed, still there, or newly broken. Use after the changes are deployed.',
    inputSchema: { url: z.string() },
  }, async ({ url }) => {
    try {
      const prevFile = listScans(norm(url)).at(-1);
      const scan = await scanPage(norm(url), { review: false });
      if (!prevFile) return text(`No earlier scan to compare with. New scan:\n\n${markdownReport(scan)}`);
      const prev = loadScan(prevFile);
      // Compare like with like: drop review checks from the old scan when the new one has none.
      const hasReview = scan.checks.some((c) => c.category === 'message' || c.category === 'design');
      if (!hasReview) { prev.checks = prev.checks.filter((c) => c.category !== 'message' && c.category !== 'design'); prev.score = score(prev.checks); }
      return text(`${compareMarkdown(scan.url, compare(prev, scan))}\n\nRemaining fixes:\n\n${fixPrompt(scan)}`);
    } catch (e) { return fail(e); }
  });

  server.registerTool('review_page_design', {
    title: 'Get material for a message and design review',
    description: 'Render the page and return laptop and phone screenshots of the first screen plus measurements and text, so YOU can review it like a copywriter and designer: does it say what it is, who it is for, the outcome, proof, one clear next step; is the main button in view; does it look template-made; does the phone layout work. Quote the page in every finding and write the exact fix. No API key needed.',
    inputSchema: { url: z.string() },
  }, async ({ url }) => {
    try {
      const scan = listScans(norm(url)).length ? loadScan(listScans(norm(url)).at(-1)) : await scanPage(norm(url), { review: false, speed: false });
      const d = scan.rendered.desktop;
      const m = scan.rendered.mobile;
      if (!d?.screenshots) return text('The page could not be rendered, so there are no screenshots.');
      const img = (f) => ({ type: 'image', data: fs.readFileSync(f).toString('base64'), mimeType: 'image/png' });
      const facts = { title: d.title, headings: d.headings, firstScreenButtonsLaptop: d.firstScreenCtas, firstScreenButtonsPhone: m?.firstScreenCtas, fonts: d.fonts, gradientBackgrounds: d.bgGradients, phoneOverflow: m?.horizontalOverflow };
      return {
        content: [
          { type: 'text', text: `Laptop first screen, then phone first screen of ${scan.url}.` },
          img(d.screenshots.firstScreen),
          ...(m?.screenshots ? [img(m.screenshots.firstScreen)] : []),
          { type: 'text', text: `Measurements: ${JSON.stringify(facts, null, 1)}\n\nPage text:\n${d.text.slice(0, 6000)}\n\nTest the headline: would a competitor's site work with it unchanged? If so it is generic: propose 3 specific ones.` },
        ],
      };
    } catch (e) { return fail(e); }
  });

  server.registerTool('check_ai_answers', {
    title: 'Does AI recommend me?',
    description: 'Ask ChatGPT, Claude, Gemini and Perplexity (whichever API keys are set) the questions buyers ask, with web search on, and report whether they name or cite the site and who they name instead.',
    inputSchema: {
      url: z.string().describe('Your site'),
      questions: z.array(z.string()).optional().describe('Questions a buyer would ask, e.g. "best changelog tool for a small SaaS". Defaults to the questions in myseo.config.json.'),
      brand: z.array(z.string()).optional().describe('Brand/product names to look for'),
    },
  }, async ({ url, questions, brand }) => {
    try {
      const site = siteFor(cfg, norm(url));
      const qs = questions?.length ? questions : site?.questions;
      if (!qs?.length) return text('Give me 3-10 questions your buyers would ask an AI assistant (or add them to myseo.config.json).');
      const r = await checkAiAnswers({ brand: brand?.length ? brand : site?.brand?.length ? site.brand : [new URL(norm(url)).host], domain: norm(url), questions: qs, providers: site?.providers });
      return text(answersMarkdown(r));
    } catch (e) { return fail(e); }
  });

  server.registerTool('search_console', {
    title: 'Google ranks from Search Console',
    description: 'Real Google data for the site: clicks, impressions, average position for each search vs the previous 28 days, searches close to the top spots, and searches that rank but get few clicks.',
    inputSchema: { property: z.string().optional().describe('"sc-domain:example.com" or "https://example.com/". Defaults to the config.'), url: z.string().optional() },
  }, async ({ property, url }) => {
    try {
      const p = property || (url && siteFor(cfg, norm(url))?.gscProperty) || cfg.sites[0]?.gscProperty;
      if (!p) return text('Which Search Console property? Pass property, or set gscProperty in myseo.config.json.');
      return text(gscMarkdown(await searchConsoleReport(p)));
    } catch (e) { return fail(e); }
  });

  server.registerTool('draft_page', {
    title: 'Draft a page for a search',
    description: 'Draft one new page for a search the site should win, using only facts from the site. If an existing page already targets that search, returns changes for that page instead (two pages for one search compete). Needs ANTHROPIC_API_KEY; without it, read the site yourself and write the page following the same rules.',
    inputSchema: { url: z.string(), query: z.string() },
  }, async ({ url, query }) => {
    try {
      const site = siteFor(cfg, norm(url));
      const r = await draftPage({ siteUrl: norm(url), query, context: site?.context || '', pages: site?.pages || [] });
      return text(JSON.stringify(r, null, 2));
    } catch (e) { return fail(e); }
  });

  server.registerTool('latest_weekly_report', {
    title: 'This week\'s report and prompt',
    description: 'Return the most recent weekly report (from `myseo weekly` or the scheduled GitHub Action) for a site: score changes, new problems, AI answers, Google ranks and this week\'s prompt.',
    inputSchema: { url: z.string().optional() },
  }, async ({ url }) => {
    const dir = path.join(DATA_DIR, 'reports');
    if (!fs.existsSync(dir)) return text('No weekly report yet. Run `npx myseo weekly`.');
    const latest = fs.readdirSync(dir).sort().at(-1);
    const files = fs.readdirSync(path.join(dir, latest)).filter((f) => f.endsWith('.md') && !f.endsWith('-prompt.md'));
    const host = url ? new URL(norm(url)).host : null;
    const f = files.find((x) => !host || x.startsWith(host)) || files[0];
    return text(f ? fs.readFileSync(path.join(dir, latest, f), 'utf8') : 'No report found.');
  });

  server.registerTool('setup_status', {
    title: 'What is set up',
    description: 'Show which optional features are configured (API keys, Search Console, config file).',
    inputSchema: {},
  }, async () => text(JSON.stringify({ providers: availableProviders(), pagespeedKey: !!(process.env.PSI_API_KEY || process.env.GOOGLE_API_KEY), searchConsole: !!(process.env.GSC_SERVICE_ACCOUNT_FILE || process.env.GSC_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_APPLICATION_CREDENTIALS), sites: cfg.sites.map((s) => s.url), dataDir: DATA_DIR }, null, 2)));

  await server.connect(new StdioServerTransport());
}
