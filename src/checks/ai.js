// Can AI assistants (ChatGPT, Claude, Perplexity, Gemini) read and quote the page?
import * as cheerio from 'cheerio';
import { check } from './util.js';
import { isAllowed } from '../robots.js';
import { fetchText } from '../net.js';

const C = 'ai';

// Crawlers that fetch pages for AI answers and search (blocking these hides you from answers).
export const ANSWER_BOTS = [
  { token: 'OAI-SearchBot', owner: 'ChatGPT search' },
  { token: 'ChatGPT-User', owner: 'ChatGPT browsing' },
  { token: 'Claude-SearchBot', owner: 'Claude search' },
  { token: 'Claude-User', owner: 'Claude browsing' },
  { token: 'PerplexityBot', owner: 'Perplexity' },
  { token: 'Perplexity-User', owner: 'Perplexity browsing' },
];
// Crawlers that collect training data (blocking is a valid choice, reported as info).
export const TRAINING_BOTS = [
  { token: 'GPTBot', owner: 'OpenAI training' },
  { token: 'ClaudeBot', owner: 'Anthropic training' },
  { token: 'Google-Extended', owner: 'Gemini training' },
  { token: 'Applebot-Extended', owner: 'Apple AI training' },
  { token: 'CCBot', owner: 'Common Crawl' },
];

const BOT_UAS = {
  GPTBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
  ClaudeBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  PerplexityBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
};

function visibleText(html) {
  const $ = cheerio.load(html || '');
  $('script,style,noscript,template,svg').remove();
  return $('body').text().replace(/\s+/g, ' ').trim();
}

function looksLikeChallenge(res) {
  return /just a moment|cf-chl|challenge-platform|attention required|verify you are human|captcha|access denied/i.test(res.text.slice(0, 5000));
}

export async function aiChecks({ url, raw, rendered, robots }) {
  const out = [];
  const u = new URL(raw.url || url);

  // robots.txt rules for AI crawlers
  const blockedAnswer = ANSWER_BOTS.filter((b) => !isAllowed(robots, b.token, u.pathname).allowed);
  out.push(blockedAnswer.length === 0
    ? check(C, 'robots-answer-bots', 'AI search crawlers allowed', 'pass', `Allowed: ${ANSWER_BOTS.map((b) => b.token).join(', ')}.`)
    : check(C, 'robots-answer-bots', 'AI search crawlers allowed', 'fail', `Blocked in robots.txt: ${blockedAnswer.map((b) => `${b.token} (${b.owner})`).join(', ')}.`, `Allow these crawlers in robots.txt so AI assistants can read and cite you: ${blockedAnswer.map((b) => `"User-agent: ${b.token}\\nAllow: /"`).join(', ')}.`, 3));
  const blockedTraining = TRAINING_BOTS.filter((b) => !isAllowed(robots, b.token, u.pathname).allowed);
  out.push(check(C, 'robots-training-bots', 'AI training crawlers', blockedTraining.length ? 'warn' : 'pass',
    blockedTraining.length ? `Blocked: ${blockedTraining.map((b) => `${b.token} (${b.owner})`).join(', ')}. Models then learn less about you, which can make them less likely to name you without searching.` : 'All allowed.',
    blockedTraining.length ? 'If you want AI models to know your brand, allow these crawlers in robots.txt. Keeping them blocked is a valid privacy choice.' : null, 0.5));

  // Bot protection: do AI crawlers get the same page as a browser?
  const botResults = await Promise.all(Object.entries(BOT_UAS).map(async ([name, ua]) => ({ name, res: await fetchText(u.href, { ua, timeout: 15000 }) })));
  const turnedAway = botResults.filter((b) => b.res.status >= 400 || b.res.status === 0 || (raw.status === 200 && looksLikeChallenge(b.res) && !looksLikeChallenge(raw)));
  out.push(turnedAway.length === 0
    ? check(C, 'bot-protection', 'AI crawlers are not blocked by a firewall', 'pass', botResults.map((b) => `${b.name}: ${b.res.status}`).join(', '))
    : check(C, 'bot-protection', 'AI crawlers are not blocked by a firewall', 'fail', turnedAway.map((b) => `${b.name} got ${b.res.status || b.res.error}${looksLikeChallenge(b.res) ? ' (challenge page)' : ''}`).join('; '), 'Your host or CDN turns AI crawlers away. In Cloudflare/Vercel/Netlify bot settings, allow verified AI search bots (OAI-SearchBot, Claude-SearchBot, PerplexityBot) or turn off "block AI bots".', 3));

  // Text without JavaScript
  const rawText = visibleText(raw.text);
  const rawWords = rawText.split(/\s+/).filter(Boolean).length;
  const renderedWords = rendered.desktop?.wordCount || 0;
  const ratio = renderedWords ? rawWords / renderedWords : 1;
  if (ratio >= 0.6) out.push(check(C, 'no-js-text', 'Text is in the HTML (readable without JavaScript)', 'pass', `${rawWords} of ${renderedWords} words are in the HTML the server sends.`));
  else out.push(check(C, 'no-js-text', 'Text is in the HTML (readable without JavaScript)', ratio < 0.2 ? 'fail' : 'warn', `Only ${rawWords} of ${renderedWords} words are in the server HTML; the rest appear after JavaScript runs. Many AI crawlers do not run JavaScript, so they see an almost empty page.`, 'Render the page on the server or pre-render it at build time (SSR/SSG, e.g. Next.js, Astro, or a prerender plugin for Vite/React) so the text is in the HTML.', 3));

  const $ = cheerio.load(raw.text || '');
  const rawH1 = $('h1').first().text().trim();
  out.push(rawH1
    ? check(C, 'no-js-h1', 'Main heading in the HTML', 'pass', `"${rawH1.slice(0, 80)}"`)
    : check(C, 'no-js-h1', 'Main heading in the HTML', 'warn', 'No H1 in the server-sent HTML.', 'Make sure the H1 is part of the server-rendered or pre-rendered HTML.'));

  // Structured data
  const ld = [];
  const ldErrors = [];
  const $r = cheerio.load(rendered.desktop?.renderedHtml || raw.text || '');
  $r('script[type="application/ld+json"]').each((_, el) => {
    try {
      const j = JSON.parse($r(el).contents().text());
      const items = Array.isArray(j) ? j : j['@graph'] ? j['@graph'] : [j];
      for (const it of items) ld.push([].concat(it['@type'] || 'unknown').join('/'));
    } catch (e) { ldErrors.push(e.message.slice(0, 80)); }
  });
  if (ldErrors.length) out.push(check(C, 'structured-data', 'Structured data (JSON-LD)', 'fail', `Invalid JSON-LD: ${ldErrors[0]}`, 'Fix the JSON syntax in the JSON-LD script.', 2));
  else if (!ld.length) out.push(check(C, 'structured-data', 'Structured data (JSON-LD)', 'warn', 'No JSON-LD structured data.', 'Add JSON-LD describing the site: Organization (name, url, logo, sameAs links) and WebSite on the homepage, plus Product/SoftwareApplication/Article/FAQPage where they fit.', 1.5));
  else out.push(check(C, 'structured-data', 'Structured data (JSON-LD)', 'pass', `Types: ${[...new Set(ld)].join(', ')}.`));
  const hasOrg = ld.some((t) => /Organization|Person|LocalBusiness|Corporation/i.test(t));
  if (ld.length && !hasOrg && u.pathname === '/') out.push(check(C, 'entity', 'Says who is behind the site (Organization or Person)', 'warn', 'No Organization or Person in the structured data.', 'Add an Organization (or Person) JSON-LD block with name, url, logo and sameAs links to your social profiles.'));

  // Link previews
  const og = (p) => $r(`meta[property="og:${p}"]`).attr('content');
  const missing = ['title', 'description', 'image'].filter((p) => !og(p));
  out.push(missing.length === 0
    ? check(C, 'open-graph', 'Link previews (Open Graph)', 'pass', `og:title "${og('title').slice(0, 60)}", image set.`)
    : check(C, 'open-graph', 'Link previews (Open Graph)', 'warn', `Missing og:${missing.join(', og:')}.`, `Add <meta property="og:${missing.join('">, <meta property="og:')}"> tags; use a 1200x630 image for og:image.`));
  const ogImage = og('image');
  if (ogImage) {
    const imgRes = await fetchText(new URL(ogImage, u).href, { method: 'GET', timeout: 12000 });
    if (imgRes.status !== 200) out.push(check(C, 'og-image', 'Preview image loads', 'warn', `og:image returned ${imgRes.status || imgRes.error}.`, 'Fix the og:image URL so it is absolute and loads.'));
  }
  if (!$r('meta[name="twitter:card"]').attr('content')) out.push(check(C, 'twitter-card', 'X/Twitter card', 'info', 'No twitter:card tag.', 'Add <meta name="twitter:card" content="summary_large_image">.'));

  // llms.txt (optional, informational)
  const llms = await fetchText(`${u.origin}/llms.txt`, { timeout: 10000 });
  out.push(check(C, 'llms-txt', 'llms.txt (optional)', 'info', llms.status === 200 && !/<html/i.test(llms.text.slice(0, 200)) ? 'Present.' : 'Not present. This is optional: Google says it does not use it, and no major assistant has committed to it.'));

  return out;
}
