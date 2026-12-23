import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRobots, isAllowed } from '../src/robots.js';

const txt = `User-agent: *
Disallow: /admin
Allow: /admin/public

User-agent: GPTBot
User-agent: ClaudeBot
Disallow: /

User-agent: OAI-SearchBot
Allow: /
Disallow: /*.pdf$

Sitemap: https://example.com/sitemap.xml`;

test('parses groups and sitemaps', () => {
  const r = parseRobots(txt);
  assert.equal(r.groups.length, 3);
  assert.deepEqual(r.sitemaps, ['https://example.com/sitemap.xml']);
});

test('specific group wins over *', () => {
  const r = parseRobots(txt);
  assert.equal(isAllowed(r, 'GPTBot', '/').allowed, false);
  assert.equal(isAllowed(r, 'ClaudeBot', '/blog').allowed, false);
  assert.equal(isAllowed(r, 'Googlebot', '/blog').allowed, true);
  assert.equal(isAllowed(r, 'Googlebot', '/admin/x').allowed, false);
});

test('longest match wins, allow on tie', () => {
  const r = parseRobots(txt);
  assert.equal(isAllowed(r, 'Googlebot', '/admin/public/page').allowed, true);
});

test('wildcards and $ anchors', () => {
  const r = parseRobots(txt);
  assert.equal(isAllowed(r, 'OAI-SearchBot', '/files/a.pdf').allowed, false);
  assert.equal(isAllowed(r, 'OAI-SearchBot', '/files/a.pdf?x=1').allowed, true);
});

test('empty robots allows everything', () => {
  assert.equal(isAllowed(parseRobots(''), 'GPTBot', '/').allowed, true);
});
