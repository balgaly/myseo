// Message and design review: an AI reads the real page (text, measurements and
// laptop + phone screenshots) and reviews it like a copywriter and a designer.
// A second pass removes anything generic or not backed by the page.
import fs from 'node:fs';
import { claude, parseJsonBlock } from './llm.js';
import { check } from './checks/util.js';

const MESSAGE_CHECKS = {
  says_what: 'Says what it is: within the first screen a visitor can tell what the product or service is.',
  who_for: 'Says who it is for: the target customer is clear.',
  outcome: 'Says the outcome: the result or benefit the visitor gets, not only features.',
  search_words: 'Uses the words buyers search: the headline or first lines use terms a buyer would type into Google or ask ChatGPT.',
  proof: 'Shows proof: testimonials, numbers, logos, reviews, credentials or a demo.',
  next_step: 'Clear next step: one obvious action, with a label that says what happens.',
};
const DESIGN_CHECKS = {
  cta_in_view: 'The main button is visible on the first screen on laptop and phone.',
  one_focus: 'One focal point: the first screen does not split attention between competing buttons or messages.',
  not_template: 'Does not look generic or AI-template-made (stock gradients, identical card rows, vague headline, emoji icons).',
  real_product: 'Shows the real product, work or people (screenshot, photo, demo), not only abstract illustrations.',
  phone_layout: 'Phone layout works: readable, nothing cramped or cut off, main message and button in view.',
  hierarchy: 'Clear visual hierarchy: headline, support text and button read in that order.',
  readability: 'Readable text: enough contrast, size and line length.',
  trust: 'Trust signals: real contact, company info, privacy/terms, secure-looking forms, social links.',
};

const SYSTEM = `You review landing pages as a senior conversion copywriter and product designer.
Judge THIS page, for THIS business and its industry's buying norms. First infer what the business is, who buys, and how buying works in this category (e.g. a consultancy is judged differently from a SaaS sign-up page or a personal site).
Rules:
- Every finding must quote or point to something specific on the page (exact text, an element, or a measurement). No advice that would fit any site.
- Test the headline: if a competitor could use it unchanged, it is generic. Say so and propose a specific one.
- Fixes must be concrete changes ready to apply: rewritten copy, which element to move/remove/add.
- Do not invent facts about the business. Use only what the page shows; if a proof point is missing, say what kind of proof to add, marked as a placeholder.
Respond with JSON only.`;

function img(file) {
  return { type: 'image', source: { type: 'base64', media_type: 'image/png', data: fs.readFileSync(file).toString('base64') } };
}

export async function reviewMessageAndDesign({ url, rendered, extraContext = '' }) {
  const d = rendered.desktop;
  const m = rendered.mobile;
  if (!d || d.error) throw new Error('Page was not rendered; cannot review.');
  const facts = {
    url,
    title: d.title,
    headings: d.headings.slice(0, 25),
    firstScreenButtonsLaptop: d.firstScreenCtas,
    firstScreenButtonsPhone: m?.firstScreenCtas,
    fonts: d.fonts,
    gradientBackgrounds: d.bgGradients,
    firstScreenImages: d.firstScreenImages,
    phoneHorizontalOverflow: m?.horizontalOverflow,
    phoneSmallTextShare: m?.smallTextRatio,
    pageHeightPx: d.pageHeight,
  };
  const keys = (o) => Object.entries(o).map(([k, v]) => `- ${k}: ${v}`).join('\n');
  const prompt = `Review this page.

${extraContext ? `Owner's context about the business: ${extraContext}\n` : ''}Measurements from the rendered page:
${JSON.stringify(facts, null, 1)}

Visible page text (truncated):
"""
${d.text.slice(0, 9000)}
"""

Image 1: laptop, first screen (1366x900). Image 2: phone, first screen (390 wide).

Message checks:
${keys(MESSAGE_CHECKS)}

Design checks:
${keys(DESIGN_CHECKS)}

Return JSON:
{
  "business": { "what": "...", "who_buys": "...", "category_norms": "..." },
  "headline": { "current": "...", "generic": true|false, "why": "...", "options": ["...", "...", "..."] },
  "message": { "<check id>": { "pass": true|false, "evidence": "quote or element", "fix": "concrete change or null" } },
  "design": { "<check id>": { "pass": true|false, "evidence": "...", "fix": "..." } },
  "top_fix": { "title": "...", "why": "...", "change": "the exact change, with rewritten copy" },
  "hero_rewrite": { "headline": "...", "subheadline": "...", "button": "...", "notes": "layout changes" }
}`;
  const content = [img(d.screenshots.firstScreen)];
  if (m?.screenshots?.firstScreen) content.push(img(m.screenshots.firstScreen));
  content.push({ type: 'text', text: prompt });
  const first = await claude({ system: SYSTEM, content, maxTokens: 6000 });
  const draft = parseJsonBlock(first.text);

  // Second pass: a critic removes generic, unsupported or contradicted findings.
  const critic = await claude({
    system: 'You are a strict editor of design and copy reviews. You only keep findings that are specific to the page and supported by its text, screenshots or measurements. Respond with JSON only.',
    content: [
      img(d.screenshots.firstScreen),
      { type: 'text', text: `Page measurements: ${JSON.stringify(facts)}\n\nPage text (truncated): """${d.text.slice(0, 5000)}"""\n\nDraft review:\n${JSON.stringify(draft)}\n\nFor every failed check: if its evidence is generic (would fit any site), not visible on the page, or contradicted by the measurements, flip it to pass=true and set "dropped": "<reason>". Tighten fixes that are vague into concrete changes. Return the same JSON shape, corrected.` },
    ],
    maxTokens: 6000,
  });
  let final;
  try { final = parseJsonBlock(critic.text); } catch { final = draft; }
  return final;
}

export function reviewToChecks(review) {
  const out = [];
  for (const [id, desc] of Object.entries(MESSAGE_CHECKS)) {
    const r = review.message?.[id];
    if (!r) continue;
    out.push(check('message', id, desc.split(':')[0], r.pass ? 'pass' : 'fail', r.evidence || '', r.pass ? null : r.fix, id === 'says_what' ? 2 : 1));
  }
  for (const [id, desc] of Object.entries(DESIGN_CHECKS)) {
    const r = review.design?.[id];
    if (!r) continue;
    out.push(check('design', id, desc.split(':')[0].replace(/\.$/, ''), r.pass ? 'pass' : 'fail', r.evidence || '', r.pass ? null : r.fix));
  }
  if (review.headline?.generic) out.push(check('message', 'headline-generic', 'Headline is specific to you', 'fail', `"${review.headline.current}": ${review.headline.why}`, `Try: ${review.headline.options?.map((o) => `"${o}"`).join(' / ')}`, 1.5));
  return out;
}
