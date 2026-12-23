// Drafts one new page for a search you can win, from your own site's facts.
// Refuses (and suggests improving the existing page instead) when a page of
// yours already answers the search, to avoid two pages competing.
import * as cheerio from 'cheerio';
import { fetchText } from './net.js';
import { claude, parseJsonBlock } from './llm.js';

async function pageFacts(url) {
  const res = await fetchText(url, { timeout: 15000 });
  const $ = cheerio.load(res.text || '');
  $('script,style,noscript,svg').remove();
  return { url, title: $('title').text().trim(), h1: $('h1').first().text().trim(), text: $('body').text().replace(/\s+/g, ' ').trim().slice(0, 4000) };
}

export async function draftPage({ siteUrl, query, context = '', pages = [], existingRanking = null }) {
  const origin = new URL(siteUrl).origin;
  const sitemap = await fetchText(`${origin}/sitemap.xml`, { timeout: 15000 });
  const sitemapUrls = [...(sitemap.text || '').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
  const sources = [...new Set([siteUrl, ...pages.map((p) => new URL(p, origin).href), ...sitemapUrls.slice(0, 6)])].slice(0, 6);
  const facts = await Promise.all(sources.map(pageFacts));
  const prompt = `You write web pages that answer one search better than anything else, using only the facts of this business.

Search to target: "${query}"
${existingRanking ? `Google Search Console shows this site already ranks for it with: ${JSON.stringify(existingRanking)}\n` : ''}${context ? `Owner's context: ${context}\n` : ''}
All URLs on the site (from the sitemap): ${sitemapUrls.slice(0, 80).join(', ') || 'unknown'}

Content of key pages:
${facts.map((f) => `--- ${f.url}\nTitle: ${f.title}\nH1: ${f.h1}\n${f.text}`).join('\n\n')}

First decide: does an existing page already target this search? If yes, do NOT write a new page (two pages for one search compete and both drop); instead return {"decision":"improve","page":"<url>","changes":["..."]}.
Otherwise return {"decision":"new","slug":"/...","title":"<=60 chars","description":"120-160 chars","h1":"...","markdown":"full page in Markdown: answer the search in the first two sentences, then sections with H2s, a short FAQ, and a call to action to the product. Use only facts from the pages above; mark anything you'd need the owner to confirm as [CONFIRM: ...]","internal_links":["existing pages that should link to this one"],"json_ld":{...FAQPage or Article schema...}}
JSON only.`;
  const r = await claude({ content: prompt, maxTokens: 8000 });
  return parseJsonBlock(r.text);
}
