import fs from 'node:fs';
import path from 'node:path';

export function loadConfig(file = process.env.MYSEO_CONFIG || 'myseo.config.json') {
  const p = path.resolve(file);
  if (!fs.existsSync(p)) return { sites: [] };
  const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
  cfg.sites = (cfg.sites || []).map((s) => ({ pages: ['/'], questions: [], brand: [], ...s, brand: [].concat(s.brand || []) }));
  return cfg;
}

export function siteFor(cfg, url) {
  const host = new URL(/^https?:/.test(url) ? url : `https://${url}`).host.replace(/^www\./, '');
  return cfg.sites.find((s) => new URL(s.url).host.replace(/^www\./, '') === host) || null;
}
