// Can Google find, read and list the page?
import * as cheerio from 'cheerio';
import { check, PLACEHOLDER_TITLES } from './util.js';
import { isAllowed } from '../robots.js';
import { fetchText } from '../net.js';

const C = 'google';

export async function googleChecks({ url, raw, rendered, robots, robotsStatus, sitemap }) {
  const out = [];
  const $ = cheerio.load(raw.text || '');
  const r = rendered.desktop || {};
  const $r = cheerio.load(r.renderedHtml || raw.text || '');
  const u = new URL(raw.url || url);

  // Reachable
  out.push(raw.status === 200
    ? check(C, 'status', 'Page loads (HTTP 200)', 'pass', `Returned ${raw.status} in ${raw.ms} ms.`)
    : check(C, 'status', 'Page loads (HTTP 200)', 'fail', `Returned ${raw.status || raw.error}.`, 'Make the page return HTTP 200 to crawlers. Check hosting, redirects and any firewall rules.', 3));

  out.push(u.protocol === 'https:'
    ? check(C, 'https', 'Served over HTTPS', 'pass', 'The final URL uses HTTPS.')
    : check(C, 'https', 'Served over HTTPS', 'fail', 'The page is served over plain HTTP.', 'Serve the site over HTTPS and redirect HTTP to HTTPS.', 2));

  // Title
  const title = ($r('title').first().text() || '').trim();
  const rawTitle = ($('title').first().text() || '').trim();
  if (!title) out.push(check(C, 'title', 'Page title', 'fail', 'No <title> found.', 'Add a <title> that names the product and what it does, 30 to 60 characters, e.g. "Brand: what it does for whom".', 3));
  else if (PLACEHOLDER_TITLES.some((re) => re.test(title))) out.push(check(C, 'title', 'Page title', 'fail', `The title is a placeholder: "${title}".`, 'Replace the placeholder title with one that says what the page offers, 30 to 60 characters.', 3));
  else out.push(check(C, 'title', 'Page title', 'pass', `"${title}"`));
  if (title) {
    const n = title.length;
    out.push(n >= 25 && n <= 65
      ? check(C, 'title-length', 'Title length', 'pass', `${n} characters.`)
      : check(C, 'title-length', 'Title length', 'warn', `${n} characters; Google usually shows about 50 to 60.`, n < 25 ? 'Make the title more descriptive: add what the page offers and for whom.' : 'Shorten the title to about 60 characters, keeping the most important words first.'));
  }
  if (title && !rawTitle) out.push(check(C, 'title-raw', 'Title in the HTML before JavaScript', 'warn', 'The title only appears after JavaScript runs.', 'Put the title in the server-sent HTML (static <title> or server rendering).'));

  // Meta description
  const desc = ($r('meta[name="description"]').attr('content') || '').trim();
  if (!desc) out.push(check(C, 'description', 'Meta description', 'fail', 'No meta description.', 'Add <meta name="description"> with a 120 to 160 character summary of what the page offers and why to click.', 2));
  else if (desc.length < 70 || desc.length > 170) out.push(check(C, 'description', 'Meta description', 'warn', `${desc.length} characters: "${desc.slice(0, 100)}"`, 'Rewrite the description to 120 to 160 characters.'));
  else out.push(check(C, 'description', 'Meta description', 'pass', `${desc.length} characters.`));

  // H1
  const h1s = r.h1 || $r('h1').map((_, e) => $r(e).text().trim()).get();
  if (h1s.length === 0) out.push(check(C, 'h1', 'One main heading (H1)', 'fail', 'No visible H1.', 'Add one H1 that says what the page is about, using the words people search.', 2));
  else if (h1s.length > 1) out.push(check(C, 'h1', 'One main heading (H1)', 'warn', `${h1s.length} H1s: ${h1s.slice(0, 3).map((t) => `"${t.slice(0, 50)}"`).join(', ')}`, 'Keep one H1 and turn the others into H2s.'));
  else out.push(check(C, 'h1', 'One main heading (H1)', 'pass', `"${h1s[0].slice(0, 100)}"`));

  // Indexing
  const robotsMeta = ($r('meta[name="robots"]').attr('content') || '') + ' ' + ($r('meta[name="googlebot"]').attr('content') || '');
  const xRobots = raw.headers?.['x-robots-tag'] || '';
  if (/noindex/i.test(robotsMeta + xRobots)) out.push(check(C, 'indexable', 'Google may index the page', 'fail', `noindex found (${robotsMeta.trim() || 'X-Robots-Tag: ' + xRobots}).`, 'Remove the noindex robots meta tag or X-Robots-Tag header if this page should appear in Google.', 3));
  else out.push(check(C, 'indexable', 'Google may index the page', 'pass', 'No noindex tag or header.'));

  const g = isAllowed(robots, 'Googlebot', u.pathname);
  out.push(g.allowed
    ? check(C, 'robots-google', 'robots.txt lets Google crawl the page', 'pass', robotsStatus === 200 ? 'Allowed.' : `No robots.txt (HTTP ${robotsStatus}), so everything is allowed.`)
    : check(C, 'robots-google', 'robots.txt lets Google crawl the page', 'fail', `Blocked by "Disallow: ${g.rule?.path}" for ${g.matchedBy}.`, `Remove or narrow "Disallow: ${g.rule?.path}" in robots.txt so Googlebot can crawl ${u.pathname}.`, 3));
  if (robotsStatus !== 200) out.push(check(C, 'robots-file', 'robots.txt exists', 'warn', `robots.txt returned ${robotsStatus}.`, 'Add a robots.txt at the site root that allows crawling and lists the sitemap: "User-agent: *\\nAllow: /\\nSitemap: https://<domain>/sitemap.xml".'));

  // Sitemap
  if (!sitemap.found) out.push(check(C, 'sitemap', 'Sitemap', 'fail', 'No sitemap found in robots.txt or at /sitemap.xml.', 'Generate /sitemap.xml listing every public page, and reference it in robots.txt with a "Sitemap:" line.', 2));
  else out.push(check(C, 'sitemap', 'Sitemap', sitemap.urls.length ? 'pass' : 'warn', `${sitemap.url} lists ${sitemap.urls.length} URLs${sitemap.includesPage === false ? ', not including this page' : ''}.`, sitemap.urls.length ? null : 'Make sure the sitemap is valid XML and lists your pages.'));
  if (sitemap.found && sitemap.includesPage === false) out.push(check(C, 'sitemap-page', 'This page is in the sitemap', 'warn', 'The page URL was not found in the sitemap.', `Add ${u.href} to the sitemap.`));

  // Canonical
  const canonical = $r('link[rel="canonical"]').attr('href');
  if (!canonical) out.push(check(C, 'canonical', 'Canonical link', 'warn', 'No canonical link.', `Add <link rel="canonical" href="${u.origin}${u.pathname}"> so duplicates (www, trailing slash, query strings) point to one URL.`));
  else {
    let abs;
    try { abs = new URL(canonical, u).href; } catch { abs = canonical; }
    const same = abs.replace(/\/$/, '') === (u.origin + u.pathname).replace(/\/$/, '');
    out.push(same
      ? check(C, 'canonical', 'Canonical link', 'pass', abs)
      : check(C, 'canonical', 'Canonical link', 'warn', `Canonical points elsewhere: ${abs}`, 'Point the canonical link at this page unless it really is a duplicate of that URL.'));
  }

  // Mobile + language
  const viewport = $r('meta[name="viewport"]').attr('content');
  out.push(viewport && /width=device-width/.test(viewport)
    ? check(C, 'viewport', 'Set up for phones (viewport tag)', 'pass', viewport)
    : check(C, 'viewport', 'Set up for phones (viewport tag)', 'fail', 'Missing <meta name="viewport" content="width=device-width, initial-scale=1">.', 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the <head>.', 2));
  out.push(r.lang || $('html').attr('lang')
    ? check(C, 'lang', 'Page language declared', 'pass', `lang="${r.lang || $('html').attr('lang')}"`)
    : check(C, 'lang', 'Page language declared', 'warn', 'No lang attribute on <html>.', 'Add lang to the <html> tag, e.g. <html lang="en">.'));

  // Links
  const internal = (r.links || []).filter((l) => { try { return new URL(l.href).host === u.host; } catch { return false; } });
  const uniqueInternal = [...new Set(internal.map((l) => l.href.split('#')[0]))].filter((h) => h !== u.href);
  out.push(uniqueInternal.length >= 3
    ? check(C, 'internal-links', 'Links to your other pages', 'pass', `${uniqueInternal.length} internal links.`)
    : check(C, 'internal-links', 'Links to your other pages', 'warn', `Only ${uniqueInternal.length} internal links with real hrefs.`, 'Link to your other key pages with normal <a href> links (not only JavaScript click handlers), so Google can find them.'));
  const emptyAnchors = (r.links || []).filter((l) => !l.text).length;
  if (emptyAnchors > 0) out.push(check(C, 'link-text', 'Links have descriptive text', emptyAnchors > 5 ? 'warn' : 'info', `${emptyAnchors} links have no text or label.`, 'Give every link visible text or an aria-label that says where it goes.'));

  // Broken internal links (sample)
  const sample = uniqueInternal.slice(0, 15);
  const results = await Promise.all(sample.map(async (href) => ({ href, res: await fetchText(href, { method: 'GET', timeout: 12000 }) })));
  const broken = results.filter((x) => x.res.status >= 400 || x.res.status === 0);
  out.push(broken.length === 0
    ? check(C, 'broken-links', 'No broken internal links', 'pass', `Checked ${sample.length} links.`)
    : check(C, 'broken-links', 'No broken internal links', 'fail', broken.map((b) => `${b.href} → ${b.res.status || b.res.error}`).join('; '), 'Fix or remove these broken links.', 2));

  // Soft 404
  const notFound = await fetchText(`${u.origin}/this-page-should-not-exist-${Date.now()}`, { timeout: 12000 });
  out.push(notFound.status === 404 || notFound.status === 410
    ? check(C, 'soft-404', 'Missing pages return 404', 'pass', `A made-up URL returned ${notFound.status}.`)
    : check(C, 'soft-404', 'Missing pages return 404', 'warn', `A made-up URL returned ${notFound.status || notFound.error} instead of 404.`, 'Make unknown URLs return HTTP 404 (for single-page apps, configure the host to send 404 for routes that do not exist), so Google does not index empty pages.'));

  // Content
  const wc = r.wordCount ?? 0;
  out.push(wc >= 250
    ? check(C, 'content', 'Enough text to understand the page', 'pass', `${wc} words.`)
    : check(C, 'content', 'Enough text to understand the page', 'warn', `${wc} words.`, 'Add more useful text: what it is, who it is for, how it works, and answers to common questions.'));

  // Favicon
  const fav = $r('link[rel~="icon"]').attr('href');
  out.push(fav ? check(C, 'favicon', 'Favicon', 'pass', fav) : check(C, 'favicon', 'Favicon', 'warn', 'No <link rel="icon">.', 'Add a favicon (at least 48x48) with <link rel="icon" href="/favicon.ico">; Google shows it next to your result.'));

  // Console errors
  if (r.consoleErrors?.length) out.push(check(C, 'js-errors', 'No JavaScript errors', 'warn', r.consoleErrors.slice(0, 3).join(' | '), 'Fix the JavaScript errors shown in the browser console.'));
  else out.push(check(C, 'js-errors', 'No JavaScript errors', 'pass', 'None logged.'));

  return out;
}
