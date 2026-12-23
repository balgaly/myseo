// Speed via Google's PageSpeed Insights API (Lighthouse on a phone and a laptop,
// plus real-user Chrome data when the site has enough traffic).
import { check } from './util.js';
import { fetchJson } from '../net.js';
import { chromium } from 'playwright';

// Fallback when the PageSpeed API is unavailable or out of quota: run Lighthouse locally.
async function runLocalLighthouse(url, strategy) {
  const { default: lighthouse } = await import('lighthouse');
  const chromeLauncher = await import('chrome-launcher');
  const flags = ['--headless=new', '--no-sandbox', '--disable-gpu'];
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (proxy) flags.push(`--proxy-server=${proxy}`);
  const chrome = await chromeLauncher.launch({ chromePath: process.env.CHROME_PATH || chromium.executablePath(), chromeFlags: flags });
  try {
    let config;
    if (strategy === 'desktop') config = (await import('lighthouse/core/config/desktop-config.js')).default;
    const result = await lighthouse(url, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance', 'seo', 'accessibility', 'best-practices'] }, config);
    return { lighthouseResult: result.lhr, local: true };
  } finally {
    await chrome.kill();
  }
}

const C = 'speed';

async function runPsi(url, strategy) {
  const params = new URLSearchParams({ url, strategy });
  for (const cat of ['performance', 'seo', 'accessibility', 'best-practices']) params.append('category', cat);
  if (process.env.PSI_API_KEY || process.env.GOOGLE_API_KEY) params.set('key', process.env.PSI_API_KEY || process.env.GOOGLE_API_KEY);
  return fetchJson(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params}`, { timeout: 150000 });
}

function summarize(psi) {
  const lh = psi.lighthouseResult;
  const a = lh.audits;
  const field = psi.loadingExperience?.metrics || {};
  const savings = (x) => Math.max(x.details?.overallSavingsMs || 0, x.metricSavings?.LCP || 0, x.metricSavings?.FCP || 0, x.metricSavings?.TBT || 0);
  const opportunities = Object.values(a)
    .filter((x) => x.score != null && x.score < 0.9 && savings(x) > 150 && !/metrics|diagnostics/.test(x.id))
    .sort((x, y) => savings(y) - savings(x))
    .slice(0, 5)
    .map((x) => ({ id: x.id, title: x.title, savingsMs: Math.round(savings(x)) }));
  return {
    scores: Object.fromEntries(Object.entries(lh.categories).map(([k, v]) => [k, Math.round((v.score ?? 0) * 100)])),
    lcpMs: a['largest-contentful-paint']?.numericValue,
    cls: a['cumulative-layout-shift']?.numericValue,
    tbtMs: a['total-blocking-time']?.numericValue,
    fcpMs: a['first-contentful-paint']?.numericValue,
    ttfbMs: a['server-response-time']?.numericValue,
    field: {
      lcp: field.LARGEST_CONTENTFUL_PAINT_MS?.percentile,
      inp: field.INTERACTION_TO_NEXT_PAINT?.percentile,
      cls: field.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile != null ? field.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100 : undefined,
    },
    opportunities,
    failedSeoAudits: Object.values(lh.categories.seo?.auditRefs || []).map((r) => a[r.id]).filter((x) => x && x.score === 0 && x.scoreDisplayMode === 'binary').map((x) => x.title),
  };
}

export async function speedChecks({ url }) {
  const out = [];
  const results = {};
  let settled = await Promise.allSettled([runPsi(url, 'mobile'), runPsi(url, 'desktop')]);
  if (settled.some((x) => x.status === 'rejected') && process.env.MYSEO_LOCAL_LIGHTHOUSE !== '0') {
    const reason = settled.find((x) => x.status === 'rejected').reason.message.slice(0, 120);
    const local = [];
    for (const strategy of ['mobile', 'desktop']) {
      try { local.push({ status: 'fulfilled', value: await runLocalLighthouse(url, strategy) }); } catch (e) { local.push({ status: 'rejected', reason: e }); }
    }
    settled = settled.map((x, i) => (x.status === 'fulfilled' ? x : local[i]));
    out.push(check(C, 'psi-fallback', 'Speed measured locally', 'info', `Google's PageSpeed API was unavailable (${reason}), so Lighthouse ran on this machine. Numbers depend on this machine's network and CPU. Set PSI_API_KEY to use Google's servers.`));
  }
  for (const [i, s] of settled.entries()) {
    const device = i === 0 ? 'phone' : 'laptop';
    if (s.status === 'rejected') {
      out.push(check(C, `psi-${device}`, `PageSpeed test (${device})`, 'info', `Could not run: ${s.reason.message.slice(0, 200)}. Set PSI_API_KEY for a higher quota.`));
      continue;
    }
    const m = summarize(s.value);
    m.source = s.value.local ? 'local Lighthouse' : 'PageSpeed Insights';
    results[device] = m;
    const perf = m.scores.performance;
    out.push(check(C, `perf-${device}`, `Speed score (${device})`, perf >= 90 ? 'pass' : perf >= 50 ? 'warn' : 'fail', `Lighthouse performance ${perf}/100.`,
      perf < 90 ? `Improve ${device} speed. Biggest wins: ${m.opportunities.map((o) => `${o.title} (~${(o.savingsMs / 1000).toFixed(1)}s)`).join('; ') || 'compress images, cut unused JavaScript, preload the hero image'}.` : null, device === 'phone' ? 2 : 1));
    const lcp = m.field.lcp ?? m.lcpMs;
    out.push(check(C, `lcp-${device}`, `Main content shows fast (LCP, ${device})`, lcp <= 2500 ? 'pass' : lcp <= 4000 ? 'warn' : 'fail', `${(lcp / 1000).toFixed(1)} s${m.field.lcp ? ' (real users)' : ' (lab)'}; good is under 2.5 s.`,
      lcp > 2500 ? 'Make the largest first-screen element load sooner: compress and resize the hero image (WebP/AVIF), add fetchpriority="high" to it, and avoid rendering it with JavaScript.' : null));
    const cls = m.field.cls ?? m.cls;
    out.push(check(C, `cls-${device}`, `No layout jumps (CLS, ${device})`, cls <= 0.1 ? 'pass' : cls <= 0.25 ? 'warn' : 'fail', `${cls?.toFixed(3)}; good is under 0.1.`,
      cls > 0.1 ? 'Reserve space for images, embeds and fonts: set width/height on images, and use font-display: optional or size-adjusted fallbacks.' : null));
    if (m.field.inp != null) out.push(check(C, `inp-${device}`, `Responds to taps fast (INP, ${device})`, m.field.inp <= 200 ? 'pass' : m.field.inp <= 500 ? 'warn' : 'fail', `${m.field.inp} ms (real users); good is under 200 ms.`, m.field.inp > 200 ? 'Break up long JavaScript tasks and defer non-critical scripts.' : null));
    else out.push(check(C, `tbt-${device}`, `Page stays responsive while loading (TBT, ${device})`, m.tbtMs <= 200 ? 'pass' : m.tbtMs <= 600 ? 'warn' : 'fail', `${Math.round(m.tbtMs)} ms blocked (lab).`, m.tbtMs > 200 ? 'Cut and defer JavaScript: remove unused libraries, split bundles, load third-party scripts after the page.' : null));
  }
  if (results.phone?.failedSeoAudits?.length) out.push(check('google', 'lighthouse-seo', "Google Lighthouse SEO audits", 'warn', `Failed: ${results.phone.failedSeoAudits.join('; ')}.`, 'Fix the failed Lighthouse SEO audits listed.'));
  return { checks: out, psi: results };
}
