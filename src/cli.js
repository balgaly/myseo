#!/usr/bin/env node
// myseo CLI
import fs from 'node:fs';
import { scanPage } from './scan.js';
import { markdownReport, fixPrompt, compare, compareMarkdown } from './report.js';
import { listScans, loadScan } from './store.js';
import { checkAiAnswers, answersMarkdown } from './answers.js';
import { searchConsoleReport, gscMarkdown } from './gsc.js';
import { draftPage } from './draft.js';
import { weeklyRun } from './weekly.js';
import { loadConfig, siteFor } from './config.js';
import { createRequire } from 'node:module';

const { version } = createRequire(import.meta.url)('../package.json');

const HELP = `myseo: find what stops Google, AI assistants and visitors, and get one prompt to fix it.

Usage:
  myseo scan <url> [--no-review] [--no-speed] [--json]   Scan a page (report + fix prompt)
  myseo prompt <url>                                     Print the fix prompt from the last scan
  myseo verify <url>                                     Rescan and show what's fixed, still there, new
  myseo answers <url> [-q "question"]... [--brand Name]  Does ChatGPT/Claude/Gemini/Perplexity name you?
  myseo ranks [property]                                 Google Search Console ranks and opportunities
  myseo draft <url> --query "search"                     Draft a page for a search you can win
  myseo weekly                                           Run the weekly check for every site in the config
  myseo mcp                                              Start the MCP server (for Claude Code, Cursor...)
  myseo --version

Config: myseo.config.json (see myseo.config.example.json). Keys: see .env.example.`;

function parse(argv) {
  const args = { _: [], q: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-q' || a === '--question') args.q.push(argv[++i]);
    else if (a.startsWith('--no-')) args[a.slice(5)] = false;
    else if (a.startsWith('--')) { const k = a.slice(2); const v = argv[i + 1]; if (v && !v.startsWith('-')) { args[k] = v; i++; } else args[k] = true; }
    else args._.push(a);
  }
  return args;
}

const log = (m) => process.stderr.write(`› ${m}\n`);
const norm = (u) => (/^https?:\/\//.test(u) ? u : `https://${u}`);

async function main() {
  const args = parse(process.argv.slice(2));
  const [cmd, target] = args._;
  if (args.version || cmd === 'version') return console.log(version);
  const cfg = loadConfig(args.config);
  switch (cmd) {
    case 'scan': {
      if (!target) throw new Error('Usage: myseo scan <url>');
      const site = siteFor(cfg, norm(target));
      const scan = await scanPage(norm(target), { review: args.review === false ? false : 'auto', speed: args.speed !== false, context: site?.context || '', log });
      if (args.json) console.log(JSON.stringify(scan, null, 2));
      else console.log(`${markdownReport(scan)}\n\n---\n## Fix prompt (paste into your AI)\n\n${fixPrompt(scan)}\n\nSaved to ${scan.dir}`);
      break;
    }
    case 'prompt': {
      const f = listScans(norm(target)).at(-1);
      if (!f) throw new Error('No scan of this page yet. Run: myseo scan <url>');
      console.log(fixPrompt(loadScan(f)));
      break;
    }
    case 'verify': {
      const prevFile = listScans(norm(target)).at(-1);
      const scan = await scanPage(norm(target), { review: args.review === false ? false : 'auto', log });
      if (!prevFile) { console.log(markdownReport(scan)); break; }
      console.log(compareMarkdown(scan.url, compare(loadScan(prevFile), scan)));
      break;
    }
    case 'answers': {
      const site = siteFor(cfg, norm(target));
      const questions = args.q.length ? args.q : site?.questions || [];
      if (!questions.length) throw new Error('Pass questions with -q "..." or add them to myseo.config.json');
      const brand = args.brand ? String(args.brand).split(',') : site?.brand?.length ? site.brand : [new URL(norm(target)).host];
      const r = await checkAiAnswers({ brand, domain: norm(target), questions, providers: site?.providers });
      console.log(args.json ? JSON.stringify(r, null, 2) : answersMarkdown(r));
      break;
    }
    case 'ranks': {
      const property = target || cfg.sites.find((s) => s.gscProperty)?.gscProperty;
      if (!property) throw new Error('Usage: myseo ranks sc-domain:example.com');
      const r = await searchConsoleReport(property);
      console.log(args.json ? JSON.stringify(r, null, 2) : gscMarkdown(r));
      break;
    }
    case 'draft': {
      if (!target || !args.query) throw new Error('Usage: myseo draft <url> --query "search"');
      const site = siteFor(cfg, norm(target));
      const r = await draftPage({ siteUrl: norm(target), query: args.query, context: site?.context || '', pages: site?.pages || [] });
      if (r.decision === 'new' && args.out) fs.writeFileSync(args.out, r.markdown);
      console.log(JSON.stringify(r, null, 2));
      break;
    }
    case 'weekly': {
      if (!cfg.sites.length) throw new Error('No sites in myseo.config.json');
      const r = await weeklyRun(cfg, { log });
      console.log(JSON.stringify(r, null, 2));
      break;
    }
    case 'mcp': {
      const { startMcp } = await import('./mcp.js');
      await startMcp();
      break;
    }
    default:
      console.log(HELP);
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
