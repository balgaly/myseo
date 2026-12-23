// Thin clients for the model APIs. All optional: each needs its own API key.
import { fetchJson } from './net.js';

export const MODELS = {
  anthropic: process.env.MYSEO_CLAUDE_MODEL || 'claude-sonnet-5-5',
  openai: process.env.MYSEO_OPENAI_MODEL || 'gpt-5.5',
  gemini: process.env.MYSEO_GEMINI_MODEL || 'gemini-3.5-flash',
  perplexity: process.env.MYSEO_PERPLEXITY_MODEL || 'sonar',
};

export function availableProviders() {
  return {
    anthropic: !!process.env.ANTHROPIC_API_KEY,
    openai: !!process.env.OPENAI_API_KEY,
    gemini: !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
    perplexity: !!process.env.PERPLEXITY_API_KEY,
  };
}

// content: string or array of Anthropic content blocks
export async function claude({ system, content, maxTokens = 4000, tools }) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const body = { model: MODELS.anthropic, max_tokens: maxTokens, messages: [{ role: 'user', content }] };
  if (system) body.system = system;
  if (tools) body.tools = tools;
  const res = await fetchJson('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
    timeout: 240000,
  });
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const citations = res.content.flatMap((b) => (b.citations || []).map((c) => c.url)).filter(Boolean);
  const searched = res.content.filter((b) => b.type === 'web_search_tool_result').flatMap((b) => (Array.isArray(b.content) ? b.content.map((r) => r.url) : []));
  return { text, citations: [...new Set([...citations, ...searched])], raw: res };
}

export function parseJsonBlock(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return JSON.parse(candidate);
}
