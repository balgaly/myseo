// Does AI recommend you? Asks ChatGPT, Claude, Gemini and Perplexity (with web
// search on, like their apps) the questions your buyers ask, and checks whether
// they name or cite you, and who they name instead.
import { claude, availableProviders, MODELS, parseJsonBlock } from './llm.js';
import { fetchJson } from './net.js';

async function askOpenAI(q) {
  const res = await fetchJson('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: MODELS.openai, input: q, tools: [{ type: 'web_search' }] }),
    timeout: 180000,
  });
  const msgs = (res.output || []).filter((o) => o.type === 'message');
  const parts = msgs.flatMap((m) => m.content || []);
  const text = parts.map((p) => p.text || '').join('\n');
  const citations = parts.flatMap((p) => (p.annotations || []).map((a) => a.url)).filter(Boolean);
  return { text, citations };
}

async function askClaude(q) {
  const r = await claude({ content: q, maxTokens: 2500, tools: [{ type: process.env.MYSEO_CLAUDE_SEARCH_TOOL || 'web_search_20250305', name: 'web_search', max_uses: 3 }] });
  return { text: r.text, citations: r.citations };
}

async function askGemini(q) {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const res = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models/${MODELS.gemini}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ parts: [{ text: q }] }], tools: [{ google_search: {} }] }),
    timeout: 180000,
  });
  const cand = res.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || '').join('');
  const citations = (cand?.groundingMetadata?.groundingChunks || []).map((c) => c.web?.uri && (c.web.title || c.web.uri)).filter(Boolean);
  return { text, citations };
}

async function askPerplexity(q) {
  const res = await fetchJson('https://api.perplexity.ai/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}` },
    body: JSON.stringify({ model: MODELS.perplexity, messages: [{ role: 'user', content: q }] }),
    timeout: 180000,
  });
  return { text: res.choices?.[0]?.message?.content || '', citations: res.citations || res.search_results?.map((s) => s.url) || [] };
}

const ASK = { openai: askOpenAI, anthropic: askClaude, gemini: askGemini, perplexity: askPerplexity };
const LABEL = { openai: 'ChatGPT', anthropic: 'Claude', gemini: 'Gemini', perplexity: 'Perplexity' };

function hostOf(x) {
  try { return new URL(x).host.replace(/^www\./, ''); } catch { return String(x).replace(/^www\./, ''); }
}

// Pulls the brands/products an answer recommends (cheap extraction with Claude when available,
// otherwise the cited domains).
async function namedBrands(answers) {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const prompt = `For each answer below, list the companies, products or people it recommends or names as options. Return JSON: {"<index>": ["Name", ...]}.\n\n${answers.map((a, i) => `[${i}] ${a.text.slice(0, 3000)}`).join('\n\n')}`;
  try {
    return parseJsonBlock((await claude({ content: prompt, maxTokens: 2000 })).text);
  } catch { return null; }
}

export async function checkAiAnswers({ brand, domain, questions, providers }) {
  const avail = availableProviders();
  const use = (providers?.length ? providers : Object.keys(ASK)).filter((p) => avail[p]);
  if (!use.length) throw new Error('No AI provider keys set. Add at least one of OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY, PERPLEXITY_API_KEY.');
  const names = [].concat(brand || []).map((b) => b.toLowerCase());
  const dom = domain ? hostOf(domain) : null;
  const jobs = [];
  for (const q of questions) for (const p of use) jobs.push({ q, p });
  const answers = await Promise.all(jobs.map(async ({ q, p }) => {
    try {
      const r = await ASK[p](q);
      const lower = r.text.toLowerCase();
      const mentioned = names.some((n) => lower.includes(n)) || (dom && lower.includes(dom));
      const cited = !!dom && r.citations.some((c) => hostOf(c).endsWith(dom));
      return { question: q, provider: LABEL[p], mentioned, cited, text: r.text, citations: [...new Set(r.citations.map(hostOf))].slice(0, 12) };
    } catch (err) {
      return { question: q, provider: LABEL[p], error: err.message.slice(0, 200), text: '', citations: [] };
    }
  }));
  const ok = answers.filter((a) => !a.error);
  const brands = await namedBrands(ok);
  if (brands) ok.forEach((a, i) => { a.named = brands[i] || brands[String(i)] || []; });
  const rivals = {};
  for (const a of ok) for (const n of a.named || a.citations) if (!names.some((b) => n.toLowerCase().includes(b)) && !(dom && n.includes(dom))) rivals[n] = (rivals[n] || 0) + 1;
  return {
    createdAt: new Date().toISOString(),
    brand, domain,
    providers: use.map((p) => LABEL[p]),
    summary: { asked: ok.length, mentioned: ok.filter((a) => a.mentioned || a.cited).length, cited: ok.filter((a) => a.cited).length },
    topRivals: Object.entries(rivals).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => ({ name, count })),
    answers,
  };
}

export function answersMarkdown(r) {
  const lines = [`# Does AI recommend ${[].concat(r.brand)[0]}?`, '', `Named or cited in **${r.summary.mentioned} of ${r.summary.asked}** answers (${r.providers.join(', ')}).`, ''];
  if (r.topRivals.length) lines.push('**Named instead:** ' + r.topRivals.map((x) => `${x.name} (${x.count})`).join(', '), '');
  const byQ = {};
  for (const a of r.answers) (byQ[a.question] ||= []).push(a);
  for (const [q, as] of Object.entries(byQ)) {
    lines.push(`## "${q}"`);
    for (const a of as) {
      if (a.error) lines.push(`- ${a.provider}: error (${a.error})`);
      else lines.push(`- ${a.provider}: ${a.cited ? 'cites you ✅' : a.mentioned ? 'mentions you ✅' : 'absent ❌'}${a.named?.length ? `; names ${a.named.slice(0, 5).join(', ')}` : ''}`);
    }
    lines.push('');
  }
  lines.push('What to do: for each question where you are absent, add a page or section that answers it directly, says who you are for, and is crawlable (check `myseo scan`). Then ask again in a week or two.');
  return lines.join('\n');
}
