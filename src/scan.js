// Runs a full scan of one page and saves it.
import path from 'node:path';
import fs from 'node:fs';
import * as cheerio from 'cheerio';
import { fetchText } from './net.js';
import { parseRobots } from './robots.js';
import { renderPage } from './render.js';
import { googleChecks } from './checks/google.js';
import { aiChecks } from './checks/ai.js';
import { speedChecks } from './checks/speed.js';
import { a11yChecks } from './checks/a11y.js';
import { reviewMessageAndDesign, reviewToChecks } from './review.js';
import { score, fixPrompt, markdownReport } from './report.js';
import { newScanDir, saveScan } from './store.js';

async function loadSitemap(origin, robots, pageUrl) {
  const candidates = robots.sitemaps.length ? robots.sitemaps : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`];
  for (const sm of candidates.slice(0, 3)) {
    const res = await fetchText(sm, { timeout: 15000 });
    if (res.status !== 200 || !/<(urlset|sitemapindex)/i.test(res.text)) continue;
    let urls = [...res.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
    if (/<sitemapindex/i.test(res.text) && urls.length) {
      const child = await fetchText(urls[0], { timeout: 15000 });
      urls = [...child.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
    }
    const norm = (x) => x.replace(/\/$/, '');
    return { found: true, url: sm, urls, includesPage: urls.length ? urls.some((x) => norm(x) === norm(pageUrl)) : null };
  }
  return { found: false, urls: [] };
}

export async function scanPage(url, { review = 'auto', speed = true, context = '', log = () => {} } = {}) {
  if (!/^https?:\/\//.test(url)) url = `https://${url}`;
  const dir = newScanDir(url);
  const notes = [];
  log(`Fetching ${url}`);
  const raw = await fetchText(url);
  const finalUrl = raw.url || url;
  const origin = new URL(finalUrl).origin;
  const robotsRes = await fetchText(`${origin}/robots.txt`, { timeout: 15000 });
  const robots = parseRobots(robotsRes.status === 200 && !/<html/i.test(robotsRes.text.slice(0, 300)) ? robotsRes.text : '');
  const sitemap = await loadSitemap(origin, robots, finalUrl);

  log('Rendering on a laptop and a phone');
  const speedPromise = speed ? speedChecks({ url: finalUrl }) : Promise.resolve({ checks: [], psi: {} });
  let rendered;
  try {
    rendered = await renderPage(finalUrl, dir);
  } catch (err) {
    notes.push(`Rendering failed: ${err.message.split('\n')[0]}`);
    rendered = { desktop: null, mobile: null };
  }
  if (rendered.desktop?.error) notes.push(`Rendering failed: ${rendered.desktop.error}`);
  if (!rendered.desktop || rendered.desktop.error) {
    // Fall back to the server HTML so link and content checks still mean something.
    const $ = cheerio.load(raw.text || '');
    $('script,style,noscript,template').remove();
    const text = $('body').text().replace(/\s+/g, ' ').trim();
    rendered.desktop = {
      fallback: true,
      renderedHtml: raw.text,
      text,
      wordCount: text.split(/\s+/).filter(Boolean).length,
      h1: $('h1').map((_, e) => $(e).text().trim()).get(),
      lang: $('html').attr('lang') || null,
      links: $('a[href]').map((_, e) => { try { return { href: new URL($(e).attr('href'), finalUrl).href, text: $(e).text().trim() }; } catch { return null; } }).get().filter(Boolean),
      consoleErrors: [],
    };
  }

  log('Running Google and AI checks');
  const [g, a] = await Promise.all([
    googleChecks({ url: finalUrl, raw, rendered, robots, robotsStatus: robotsRes.status, sitemap }),
    aiChecks({ url: finalUrl, raw, rendered, robots }),
  ]);
  log('Waiting for Google PageSpeed (phone + laptop)');
  const sp = await speedPromise;
  const checks = [...g, ...a, ...sp.checks, ...a11yChecks({ rendered, psi: sp.psi })];

  let reviewResult = null;
  const wantReview = review === true || (review === 'auto' && process.env.ANTHROPIC_API_KEY);
  if (wantReview && rendered.desktop && !rendered.desktop.fallback) {
    log('AI message and design review');
    try {
      reviewResult = await reviewMessageAndDesign({ url: finalUrl, rendered, extraContext: context });
      checks.push(...reviewToChecks(reviewResult));
    } catch (err) {
      notes.push(`Message and design review failed: ${err.message.slice(0, 200)}`);
    }
  } else if (!wantReview) {
    notes.push('Message and design review skipped (set ANTHROPIC_API_KEY, or ask your agent to review the screenshots).');
  }

  const strip = (r) => (r ? { ...r, renderedHtml: undefined, text: r.text?.slice(0, 6000) } : r);
  const scan = {
    tool: 'myseo',
    version: 1,
    url: finalUrl,
    requestedUrl: url,
    createdAt: new Date().toISOString(),
    dir,
    score: score(checks),
    checks,
    review: reviewResult,
    psi: sp.psi,
    rendered: { desktop: strip(rendered.desktop), mobile: strip(rendered.mobile) },
    robots: { status: robotsRes.status, sitemaps: robots.sitemaps },
    sitemap: { found: sitemap.found, url: sitemap.url, count: sitemap.urls.length },
    notes,
  };
  saveScan(dir, scan);
  fs.writeFileSync(path.join(dir, 'report.md'), markdownReport(scan));
  fs.writeFileSync(path.join(dir, 'fix-prompt.md'), fixPrompt(scan));
  return scan;
}
