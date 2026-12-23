// Scan history on disk: .myseo/<host><path-slug>/<timestamp>/scan.json
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.MYSEO_DIR || path.resolve('.myseo');

export function pageKey(url) {
  const u = new URL(url);
  const slug = (u.pathname.replace(/\/+$/, '') || '/home').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
  return path.join(u.host, slug || 'home');
}

export function newScanDir(url) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(DATA_DIR, 'scans', pageKey(url), stamp);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function saveScan(dir, scan) {
  fs.writeFileSync(path.join(dir, 'scan.json'), JSON.stringify(scan, null, 2));
}

export function listScans(url) {
  const base = path.join(DATA_DIR, 'scans', pageKey(url));
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).sort().map((d) => path.join(base, d, 'scan.json')).filter((f) => fs.existsSync(f));
}

export function loadScan(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function latestScans(url, n = 2) {
  return listScans(url).slice(-n).map(loadScan);
}
