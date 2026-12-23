import { test } from 'node:test';
import assert from 'node:assert/strict';
import { score, issues, compare, fixPrompt } from '../src/report.js';
import { check } from '../src/checks/util.js';

const a = [check('google', 'title', 'Page title', 'fail', 'none', 'add one', 3), check('google', 'h1', 'H1', 'pass', 'ok'), check('ai', 'llms', 'llms', 'info', 'x')];
const b = [check('google', 'title', 'Page title', 'pass', 'ok', null, 3), check('google', 'h1', 'H1', 'warn', 'two', 'keep one'), check('ai', 'llms', 'llms', 'info', 'x')];

test('scores ignore info and weight checks', () => {
  const s = score(a);
  assert.equal(s.categories.google.score, 25);
  assert.equal(s.categories.ai, undefined);
});

test('issues rank failures first', () => {
  assert.deepEqual(issues([...b, ...a]).map((c) => c.status), ['fail', 'warn']);
});

test('compare finds fixed and new', () => {
  const d = compare({ checks: a, score: score(a) }, { checks: b, score: score(b) });
  assert.deepEqual(d.fixed, ['Page title']);
  assert.equal(d.new.length, 1);
});

test('fix prompt lists fixes and things not to break', () => {
  const p = fixPrompt({ url: 'https://x.com/', checks: [...a] });
  assert.match(p, /Page title/);
  assert.match(p, /Don't break/);
});
