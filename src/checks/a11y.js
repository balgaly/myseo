// Accessibility via axe-core (run in the rendered page) plus phone usability measurements.
import { check } from './util.js';

const C = 'a11y';
const IMPACT_WEIGHT = { critical: 3, serious: 2, moderate: 1, minor: 0.5 };

export function a11yChecks({ rendered, psi }) {
  const out = [];
  const axe = rendered.desktop?.axe;
  if (!axe || axe.error) {
    out.push(check(C, 'axe', 'Accessibility scan', 'info', axe?.error ? `axe could not run: ${axe.error}` : 'The page could not be rendered, so axe did not run.'));
  } else if (!axe.violations.length) {
    out.push(check(C, 'axe', 'No accessibility violations found by axe', 'pass', `${axe.passes ?? 'All'} rules passed.`));
  } else {
    for (const v of axe.violations) {
      const ex = v.examples.map((e) => e.target).join(', ');
      out.push(check(C, `axe-${v.id}`, v.help, v.impact === 'critical' || v.impact === 'serious' ? 'fail' : 'warn',
        `${v.nodes} element(s), impact ${v.impact}. e.g. ${ex}`, `${v.help}. Affected: ${ex}. Guidance: ${v.helpUrl}`, IMPACT_WEIGHT[v.impact] ?? 1));
    }
  }
  const m = rendered.mobile || {};
  if (m.horizontalOverflow != null) out.push(m.horizontalOverflow
    ? check(C, 'phone-overflow', 'Fits the phone screen (no sideways scroll)', 'fail', 'The page is wider than the phone screen.', 'Find the element wider than the viewport (fixed widths, wide images, long words) and make it responsive (max-width: 100%).', 2)
    : check(C, 'phone-overflow', 'Fits the phone screen (no sideways scroll)', 'pass', 'No horizontal overflow at 390 px.'));
  if (m.smallTextRatio != null) out.push(m.smallTextRatio > 0.15
    ? check(C, 'phone-small-text', 'Text is big enough on phones', 'warn', `${Math.round(m.smallTextRatio * 100)}% of text elements are under 12 px.`, 'Use at least 16 px for body text and 12 px for small print on phones.')
    : check(C, 'phone-small-text', 'Text is big enough on phones', 'pass', 'Text sizes are fine.'));
  if (m.smallTapTargets != null) out.push(m.smallTapTargets > 3
    ? check(C, 'tap-targets', 'Buttons and links are easy to tap', 'warn', `${m.smallTapTargets} tap targets are smaller than 24x24 px.`, 'Make buttons and links at least 24x24 px (44x44 is better) with space between them.')
    : check(C, 'tap-targets', 'Buttons and links are easy to tap', 'pass', 'Tap targets are big enough.'));
  const lh = psi?.phone?.scores?.accessibility;
  if (lh != null) out.push(check(C, 'lighthouse-a11y', 'Google Lighthouse accessibility score', lh >= 90 ? 'pass' : lh >= 70 ? 'warn' : 'fail', `${lh}/100 on a phone.`));
  return out;
}
