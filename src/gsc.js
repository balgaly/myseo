// Google Search Console: your real Google ranks, clicks and the searches you
// are close to winning. Uses a Google Cloud service account that you add as a
// user (read-only is enough) on your Search Console property.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fetchJson } from './net.js';

function loadServiceAccount() {
  const raw = process.env.GSC_SERVICE_ACCOUNT_JSON
    || (process.env.GSC_SERVICE_ACCOUNT_FILE && fs.readFileSync(process.env.GSC_SERVICE_ACCOUNT_FILE, 'utf8'))
    || (process.env.GOOGLE_APPLICATION_CREDENTIALS && fs.readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
  if (!raw) throw new Error('Search Console is not set up. Set GSC_SERVICE_ACCOUNT_FILE (path to a service-account JSON key) or GSC_SERVICE_ACCOUNT_JSON. See README, "Search Console".');
  return JSON.parse(raw);
}

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

async function accessToken() {
  const sa = loadServiceAccount();
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = b64url(crypto.createSign('RSA-SHA256').update(`${header}.${claim}`).sign(sa.private_key));
  const res = await fetchJson('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claim}.${sig}` }),
  });
  return res.access_token;
}

const day = (d) => d.toISOString().slice(0, 10);

async function query(token, property, body) {
  const res = await fetchJson(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return res.rows || [];
}

// property: "sc-domain:example.com" or "https://example.com/"
export async function searchConsoleReport(property, { days = 28 } = {}) {
  const token = await accessToken();
  const end = new Date(Date.now() - 3 * 86400000); // data lags ~2-3 days
  const start = new Date(end - (days - 1) * 86400000);
  const prevEnd = new Date(start - 86400000);
  const prevStart = new Date(prevEnd - (days - 1) * 86400000);
  const base = { dimensions: ['query'], rowLimit: 500 };
  const [cur, prev, pages, totalsCur, totalsPrev] = await Promise.all([
    query(token, property, { ...base, startDate: day(start), endDate: day(end) }),
    query(token, property, { ...base, startDate: day(prevStart), endDate: day(prevEnd) }),
    query(token, property, { dimensions: ['page'], rowLimit: 50, startDate: day(start), endDate: day(end) }),
    query(token, property, { startDate: day(start), endDate: day(end) }),
    query(token, property, { startDate: day(prevStart), endDate: day(prevEnd) }),
  ]);
  const prevMap = new Map(prev.map((r) => [r.keys[0], r]));
  const rows = cur.map((r) => ({
    query: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position,
    prevPosition: prevMap.get(r.keys[0])?.position ?? null,
  }));
  const t = (x) => x[0] || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
  return {
    property,
    range: { start: day(start), end: day(end), previous: { start: day(prevStart), end: day(prevEnd) } },
    totals: { current: t(totalsCur), previous: t(totalsPrev) },
    topQueries: [...rows].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 15),
    // Page 1 bottom / page 2: worth improving the page that already ranks.
    nearWins: rows.filter((r) => r.position >= 4.5 && r.position <= 20 && r.impressions >= 20).sort((a, b) => b.impressions - a.impressions).slice(0, 15),
    // Ranks well but few people click: rewrite the title and description.
    lowCtr: rows.filter((r) => r.position <= 5 && r.impressions >= 50 && r.ctr < 0.02).sort((a, b) => b.impressions - a.impressions).slice(0, 10),
    movers: rows.filter((r) => r.prevPosition != null && Math.abs(r.prevPosition - r.position) >= 3 && r.impressions >= 10).sort((a, b) => (a.position - a.prevPosition) - (b.position - b.prevPosition)).slice(0, 10),
    topPages: pages.map((r) => ({ page: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position })).slice(0, 15),
  };
}

const f = (n, d = 1) => (n == null ? '–' : Number(n).toFixed(d));

export function gscMarkdown(r) {
  const c = r.totals.current;
  const p = r.totals.previous;
  const pct = (a, b) => (b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%` : 'new');
  const lines = [
    `# Google Search: ${r.property}`, '', `${r.range.start} to ${r.range.end}, compared with the ${r.range.previous.start} to ${r.range.previous.end} period.`, '',
    `- Clicks: **${c.clicks}** (${pct(c.clicks, p.clicks)})`, `- Impressions: **${c.impressions}** (${pct(c.impressions, p.impressions)})`, `- Average position: **${f(c.position)}** (was ${f(p.position)})`, '',
    '## Top searches', '| Search | Clicks | Impr. | Position | Was |', '|---|---|---|---|---|',
    ...r.topQueries.map((q) => `| ${q.query} | ${q.clicks} | ${q.impressions} | ${f(q.position)} | ${f(q.prevPosition)} |`),
  ];
  if (r.nearWins.length) lines.push('', '## Close to page 1 top spots (improve the page that ranks)', ...r.nearWins.map((q) => `- "${q.query}": position ${f(q.position)}, ${q.impressions} impressions`));
  if (r.lowCtr.length) lines.push('', '## Ranks well, few clicks (rewrite title and description)', ...r.lowCtr.map((q) => `- "${q.query}": position ${f(q.position)}, CTR ${(q.ctr * 100).toFixed(1)}%`));
  if (r.movers.length) lines.push('', '## Biggest moves', ...r.movers.map((q) => `- "${q.query}": ${f(q.prevPosition)} → ${f(q.position)}`));
  return lines.join('\n');
}
