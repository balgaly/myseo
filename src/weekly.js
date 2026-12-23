// The weekly run: rescan every page, compare with last week, check AI answers
// and Search Console, and write one report plus one fix prompt per site.
import fs from 'node:fs';
import path from 'node:path';
import { scanPage } from './scan.js';
import { compare, issues, CATEGORIES } from './report.js';
import { listScans, loadScan, DATA_DIR } from './store.js';
import { checkAiAnswers, answersMarkdown } from './answers.js';
import { searchConsoleReport, gscMarkdown } from './gsc.js';
import { availableProviders } from './llm.js';

export async function weeklyRun(cfg, { log = console.error } = {}) {
  const date = new Date().toISOString().slice(0, 10);
  const outDir = path.join(DATA_DIR, 'reports', date);
  fs.mkdirSync(outDir, { recursive: true });
  const summaries = [];
  for (const site of cfg.sites) {
    const host = new URL(site.url).host;
    log(`== ${host}`);
    const sections = [`# Weekly report: ${host} (${date})`, ''];
    const promptParts = [];
    const pageLines = [];
    for (const p of site.pages.slice(0, 25)) {
      const url = new URL(p, site.url).href;
      const prevFile = listScans(url).at(-1);
      const prev = prevFile ? loadScan(prevFile) : null;
      log(`scan ${url}`);
      try {
        const scan = await scanPage(url, { context: site.context || '', review: url === new URL('/', site.url).href ? 'auto' : false, log });
        const diff = prev ? compare(prev, scan) : null;
        pageLines.push(`| ${new URL(url).pathname} | ${scan.score.overall} | ${diff ? `${diff.after - diff.before >= 0 ? '+' : ''}${diff.after - diff.before}` : 'first scan'} | ${issues(scan.checks).length} | ${diff ? diff.fixed.length : '–'} | ${diff ? diff.new.length : '–'} |`);
        const list = issues(scan.checks).slice(0, 12);
        if (list.length) promptParts.push(`### ${url}\n${list.map((c, i) => `${i + 1}. [${CATEGORIES[c.category]}] ${c.title}. Found: ${c.detail.replace(/\.$/, '')}. Change: ${c.fix}`).join('\n')}`);
        if (diff?.new.length) sections.push(`New problems on ${url}:`, ...diff.new.map((x) => `- ${x}`), '');
      } catch (err) {
        pageLines.push(`| ${new URL(url).pathname} | error | | | | |`);
        sections.push(`Scan of ${url} failed: ${err.message}`, '');
      }
    }
    sections.push('## Pages', '| Page | Score | Change | To fix | Fixed | New |', '|---|---|---|---|---|---|', ...pageLines, '');

    let answers = null;
    if (!site.questions?.length) sections.push('AI answers: skipped (add "questions" for this site in the config).', '');
    else if (!Object.values(availableProviders()).some(Boolean)) sections.push('AI answers: skipped (no AI provider API key set).', '');
    if (site.questions?.length && Object.values(availableProviders()).some(Boolean)) {
      log('AI answers');
      try {
        answers = await checkAiAnswers({ brand: site.brand.length ? site.brand : [host], domain: site.url, questions: site.questions, providers: site.providers });
        fs.writeFileSync(path.join(outDir, `${host}-ai-answers.json`), JSON.stringify(answers, null, 2));
        sections.push(answersMarkdown(answers).replace(/^# /, '## '), '');
        const absent = [...new Set(answers.answers.filter((a) => !a.error && !a.mentioned && !a.cited).map((a) => a.question))];
        if (absent.length) promptParts.push(`### Get named in AI answers\nAI assistants do not name us for: ${absent.map((q) => `"${q}"`).join(', ')}. For each, propose where an existing page should answer it directly (or, if none fits, one new page), using only true facts about us. Do not create more than 2 new pages.`);
      } catch (err) { sections.push(`AI answers check failed: ${err.message}`, ''); }
    }

    if (site.gscProperty) {
      log('Search Console');
      try {
        const g = await searchConsoleReport(site.gscProperty);
        fs.writeFileSync(path.join(outDir, `${host}-search-console.json`), JSON.stringify(g, null, 2));
        sections.push(gscMarkdown(g).replace(/^# /, '## '), '');
        if (g.lowCtr.length) promptParts.push(`### Get more clicks from Google\nThese searches rank in the top 5 but few people click. Rewrite the title and meta description of the page that ranks for each, to match what the searcher wants: ${g.lowCtr.map((q) => `"${q.query}"`).join(', ')}.`);
        if (g.nearWins.length) promptParts.push(`### Searches we are close to winning\nImprove the existing page that ranks for each (answer the search in the first lines, add a section, add 2-3 internal links to it). Do not create a second page for the same search: ${g.nearWins.slice(0, 5).map((q) => `"${q.query}" (position ${q.position.toFixed(1)})`).join(', ')}.`);
      } catch (err) { sections.push(`Search Console failed: ${err.message}`, ''); }
    }

    const prompt = promptParts.length
      ? `You are working on ${site.url}. Here is this week's SEO and AI-visibility work. Make the code changes in order; for anything that needs a hosting setting or a decision from me, list it at the end. Keep the visual design unless a task asks otherwise, and do not invent facts.\n\n${promptParts.join('\n\n')}`
      : `Nothing to fix on ${site.url} this week.`;
    sections.push('## This week\'s prompt', 'Paste this into your AI coding agent:', '', '```', prompt, '```');
    const file = path.join(outDir, `${host}.md`);
    fs.writeFileSync(file, sections.join('\n'));
    fs.writeFileSync(path.join(outDir, `${host}-prompt.md`), prompt);
    summaries.push({ host, file, pages: pageLines.length, answers: answers?.summary ?? null });
  }
  return { date, outDir, summaries };
}
