// Scoring, the readable report, and the one-paste fix prompt for an AI coding agent.

export const CATEGORIES = {
  google: 'Google ready',
  ai: 'AI ready',
  speed: 'Speed',
  a11y: 'Accessibility',
  message: 'Message',
  design: 'Design',
};
const CATEGORY_WEIGHT = { google: 1.2, ai: 1.1, speed: 1, a11y: 0.8, message: 1, design: 0.8 };
const SEVERITY = { fail: 0, warn: 1 };

export function score(checks) {
  const byCat = {};
  for (const c of checks) {
    if (c.status === 'info') continue;
    const s = (byCat[c.category] ||= { got: 0, max: 0, fail: 0, warn: 0 });
    s.max += c.weight;
    s.got += c.status === 'pass' ? c.weight : c.status === 'warn' ? c.weight * 0.5 : 0;
    if (c.status === 'fail') s.fail++;
    if (c.status === 'warn') s.warn++;
  }
  const categories = {};
  let wsum = 0;
  let total = 0;
  for (const [cat, s] of Object.entries(byCat)) {
    const value = Math.round((100 * s.got) / s.max);
    categories[cat] = { score: value, toFix: s.fail + s.warn };
    total += value * CATEGORY_WEIGHT[cat];
    wsum += CATEGORY_WEIGHT[cat];
  }
  return { overall: wsum ? Math.round(total / wsum) : 0, categories };
}

// Issues ranked by what they cost: failures first, then by weight.
export function issues(checks) {
  return checks
    .filter((c) => (c.status === 'fail' || c.status === 'warn') && c.fix)
    .sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status] || b.weight - a.weight);
}

export function fixPrompt(scan) {
  const list = issues(scan.checks);
  if (!list.length) return `myseo found nothing to fix on ${scan.url}. Keep it that way: do not change the page title, meta description, canonical link, robots.txt or structured data without a reason.`;
  const keep = scan.checks.filter((c) => c.status === 'pass' && ['title', 'description', 'h1', 'canonical', 'indexable', 'robots-google', 'robots-answer-bots', 'structured-data', 'no-js-text', 'sitemap', 'viewport'].includes(c.id));
  const lines = [
    `You are working on the website ${scan.url}. A scan found ${list.length} things that stop Google, AI assistants or visitors. Fix them in the code, in this order. Where a fix needs a hosting or DNS setting you cannot change, tell me exactly what to change and where.`,
    '',
    '## Fix',
  ];
  list.forEach((c, i) => {
    lines.push(`${i + 1}. [${CATEGORIES[c.category]}${c.status === 'fail' ? '' : ', minor'}] ${c.title}`);
    lines.push(`   Found: ${c.detail}`);
    lines.push(`   Change: ${c.fix}`);
  });
  if (keep.length) {
    lines.push('', "## Don't break (these already work)");
    for (const c of keep) lines.push(`- ${c.title}: ${c.detail}`);
  }
  lines.push('', '## Rules', '- Keep the visual design unless a fix above asks for a change.', '- Do not add pages, keywords or text that is not true for this business.', '- When done, list what you changed per file, and what needs me.');
  return lines.join('\n');
}

const ICON = { pass: '✅', warn: '⚠️', fail: '❌', info: 'ℹ️' };

export function markdownReport(scan) {
  const s = scan.score;
  const lines = [`# myseo: ${scan.url}`, '', `Scanned ${new Date(scan.createdAt).toUTCString()}`, '', `**Overall: ${s.overall}/100**`, ''];
  lines.push('| Category | Score | To fix |', '|---|---|---|');
  for (const [cat, v] of Object.entries(s.categories)) lines.push(`| ${CATEGORIES[cat]} | ${v.score} | ${v.toFix} |`);
  if (scan.review?.top_fix) {
    lines.push('', '## #1 message and design fix', `**${scan.review.top_fix.title}**: ${scan.review.top_fix.why}`, '', scan.review.top_fix.change);
  }
  if (scan.review?.hero_rewrite) {
    const h = scan.review.hero_rewrite;
    lines.push('', '## Suggested first screen', `- Headline: ${h.headline}`, `- Subheadline: ${h.subheadline}`, `- Button: ${h.button}`, h.notes ? `- Layout: ${h.notes}` : '');
  }
  for (const cat of Object.keys(CATEGORIES)) {
    const cs = scan.checks.filter((c) => c.category === cat);
    if (!cs.length) continue;
    lines.push('', `## ${CATEGORIES[cat]}`);
    for (const c of cs.sort((a, b) => ['fail', 'warn', 'info', 'pass'].indexOf(a.status) - ['fail', 'warn', 'info', 'pass'].indexOf(b.status))) {
      lines.push(`- ${ICON[c.status]} **${c.title}**: ${c.detail}${c.fix && c.status !== 'pass' && c.status !== 'info' ? `\n  - Fix: ${c.fix}` : ''}`);
    }
  }
  if (scan.notes?.length) lines.push('', '## Notes', ...scan.notes.map((n) => `- ${n}`));
  return lines.join('\n');
}

// Compares two scans of the same page.
export function compare(before, after) {
  const key = (c) => `${c.category}:${c.id}`;
  const bad = (c) => c.status === 'fail' || c.status === 'warn';
  const prev = new Map(before.checks.map((c) => [key(c), c]));
  const next = new Map(after.checks.map((c) => [key(c), c]));
  const fixed = [];
  const still = [];
  const added = [];
  for (const [k, c] of prev) {
    if (!bad(c)) continue;
    const n = next.get(k);
    if (!n || n.status === 'pass') fixed.push(c);
    else still.push(n);
  }
  for (const [k, c] of next) if (bad(c) && !(prev.has(k) && bad(prev.get(k)))) added.push(c);
  return {
    before: before.score.overall,
    after: after.score.overall,
    categories: Object.fromEntries(Object.keys({ ...before.score.categories, ...after.score.categories }).map((cat) => [cat, [before.score.categories[cat]?.score ?? null, after.score.categories[cat]?.score ?? null]])),
    fixed: fixed.map((c) => c.title),
    stillThere: still.map((c) => c.title),
    new: added.map((c) => `${c.title}: ${c.detail}`),
  };
}

export function compareMarkdown(url, d) {
  const lines = [`# Rescan of ${url}: ${d.before} → ${d.after}`, ''];
  lines.push(`${d.fixed.length} fixed, ${d.stillThere.length} still there, ${d.new.length} new.`, '');
  if (d.fixed.length) lines.push('## Fixed', ...d.fixed.map((t) => `- ${t}`), '');
  if (d.stillThere.length) lines.push('## Still there', ...d.stillThere.map((t) => `- ${t}`), '');
  if (d.new.length) lines.push('## New problems', ...d.new.map((t) => `- ${t}`), '');
  return lines.join('\n');
}
