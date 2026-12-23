// Minimal robots.txt parser following Google's rules: the most specific
// user-agent group wins, then the longest matching rule (allow wins ties).

export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (key === 'sitemap') sitemaps.push(value);
      else if ((key === 'allow' || key === 'disallow') && current) current.rules.push({ allow: key === 'allow', path: value });
    }
  }
  return { groups, sitemaps };
}

function ruleMatches(rulePath, path) {
  if (rulePath === '') return false;
  const anchored = rulePath.endsWith('$');
  const pattern = (anchored ? rulePath.slice(0, -1) : rulePath)
    .split('*')
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + pattern + (anchored ? '$' : '')).test(path);
}

// Returns { allowed, group } for a given bot token (e.g. "GPTBot") and URL path.
export function isAllowed(robots, botToken, path = '/') {
  const token = botToken.toLowerCase();
  let group = robots.groups.find((g) => g.agents.includes(token));
  let matchedBy = token;
  if (!group) {
    group = robots.groups.find((g) => g.agents.includes('*'));
    matchedBy = '*';
  }
  if (!group) return { allowed: true, matchedBy: null };
  let best = null;
  for (const rule of group.rules) {
    if (!ruleMatches(rule.path, path)) continue;
    const len = rule.path.length;
    if (!best || len > best.len || (len === best.len && rule.allow)) best = { len, allow: rule.allow, rule };
  }
  return { allowed: best ? best.allow : true, matchedBy, rule: best?.rule ?? null };
}
