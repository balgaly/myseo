// Renders a page in Chromium on a laptop and a phone viewport, collects what a
// visitor sees, takes screenshots and runs the axe accessibility checker.
import { chromium, devices } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

function launchOptions() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const opts = { headless: true };
  if (proxy) opts.proxy = { server: proxy, bypass: process.env.NO_PROXY || '' };
  return opts;
}

// Runs inside the page: gathers structure, content and layout measurements.
function collect() {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const text = (document.body?.innerText || '').replace(/\s+\n/g, '\n').trim();
  const headings = [...document.querySelectorAll('h1,h2,h3')].filter(vis).slice(0, 40).map((h) => ({ tag: h.tagName.toLowerCase(), text: h.innerText.trim().slice(0, 160) }));
  const links = [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.href, text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 80) }));
  const ctas = [...document.querySelectorAll('a,button,[role=button],input[type=submit]')]
    .filter(vis)
    .map((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return {
        text: (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 60),
        top: Math.round(r.top + window.scrollY),
        inFirstScreen: r.top < vh && r.bottom > 0,
        inline: s.display === 'inline' && !!el.closest('p,li,td,dd,blockquote'),
        filled: s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent',
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
    })
    .filter((c) => c.text);
  const smallTapTargets = ctas.filter((c) => !c.inline && (c.h < 24 || c.w < 24)).length;
  let smallText = 0;
  let textNodes = 0;
  for (const el of document.querySelectorAll('p,li,span,a,td,label')) {
    if (!vis(el) || !el.innerText?.trim()) continue;
    textNodes++;
    if (parseFloat(getComputedStyle(el).fontSize) < 12) smallText++;
  }
  const imgs = [...document.querySelectorAll('img')];
  const firstScreenImages = imgs.filter((i) => vis(i) && i.getBoundingClientRect().top < vh).map((i) => ({ src: i.currentSrc || i.src, alt: i.alt, w: i.naturalWidth, h: i.naturalHeight }));
  const fonts = [...new Set([...document.querySelectorAll('h1,h2,p,button')].slice(0, 60).map((e) => getComputedStyle(e).fontFamily.split(',')[0].replace(/["']/g, '').trim()))];
  const bgGradients = [...document.querySelectorAll('section,div,header,main')].slice(0, 400).filter((e) => getComputedStyle(e).backgroundImage.includes('gradient')).length;
  return {
    title: document.title,
    lang: document.documentElement.lang || null,
    text: text.slice(0, 20000),
    wordCount: text.split(/\s+/).filter(Boolean).length,
    headings,
    h1: headings.filter((h) => h.tag === 'h1').map((h) => h.text),
    links,
    ctas: ctas.slice(0, 60),
    firstScreenCtas: ctas.filter((c) => c.inFirstScreen).slice(0, 12),
    smallTapTargets,
    smallTextRatio: textNodes ? smallText / textNodes : 0,
    horizontalOverflow: document.documentElement.scrollWidth > vw + 2,
    pageHeight: document.documentElement.scrollHeight,
    firstScreenImages: firstScreenImages.slice(0, 10),
    imagesWithoutAlt: imgs.filter((i) => !i.hasAttribute('alt')).length,
    fonts,
    bgGradients,
    viewport: { w: vw, h: vh },
  };
}

async function renderOne(browser, url, contextOptions, outDir, label, runAxe) {
  const context = await browser.newContext({ ...contextOptions, ignoreHTTPSErrors: false, bypassCSP: true });
  const page = await context.newPage();
  const consoleErrors = [];
  const failedRequests = [];
  page.on('console', (m) => m.type() === 'error' && !/net::ERR_(TUNNEL|PROXY|NAME_NOT_RESOLVED|BLOCKED_BY_CLIENT|INTERNET_DISCONNECTED)/.test(m.text()) && consoleErrors.push(m.text().slice(0, 200)));
  page.on('requestfailed', (r) => failedRequests.push(r.url().slice(0, 200)));
  const started = Date.now();
  let response;
  try {
    response = await page.goto(url, { waitUntil: 'load', timeout: 45000 });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  } catch (err) {
    await context.close();
    return { error: err.message.split('\n')[0] };
  }
  const loadMs = Date.now() - started;
  let data;
  try {
    data = await page.evaluate(collect);
  } catch (err) {
    await context.close();
    return { error: `Could not read the page: ${err.message.split('\n')[0]}` };
  }
  const shotFirst = path.join(outDir, `${label}-first-screen.png`);
  const shotFull = path.join(outDir, `${label}-full.png`);
  await page.screenshot({ path: shotFirst });
  await page.screenshot({ path: shotFull, fullPage: data.pageHeight < 12000 }).catch(() => {});
  let axe = null;
  if (runAxe) {
    try {
    await page.addScriptTag({ content: AXE_SOURCE });
    axe = await page.evaluate(async () => {
      // eslint-disable-next-line no-undef
      const r = await axe.run(document, { resultTypes: ['violations', 'incomplete'] });
      return {
        violations: r.violations.map((v) => ({
          id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, nodes: v.nodes.length,
          examples: v.nodes.slice(0, 3).map((n) => ({ target: n.target.join(' '), html: n.html.slice(0, 160) })),
        })),
        passes: r.passes?.length ?? null,
      };
    });
    } catch (err) {
      axe = { error: err.message.split('\n')[0].slice(0, 200) };
    }
  }
  const html = await page.content();
  await context.close();
  return {
    status: response?.status() ?? null,
    finalUrl: page.url(),
    loadMs,
    consoleErrors: consoleErrors.slice(0, 10),
    failedRequests: failedRequests.slice(0, 10),
    screenshots: { firstScreen: shotFirst, full: shotFull },
    renderedHtmlLength: html.length,
    renderedHtml: html,
    axe,
    ...data,
  };
}

export async function renderPage(url, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch(launchOptions());
  try {
    const desktop = await renderOne(browser, url, { viewport: { width: 1366, height: 900 } }, outDir, 'laptop', true);
    const mobile = await renderOne(browser, url, { ...devices['iPhone 13'] }, outDir, 'phone', false);
    return { desktop, mobile };
  } finally {
    await browser.close();
  }
}
