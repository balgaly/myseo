// A check result: one test, its outcome, why it matters and the fix.
// status: pass | warn | fail | info (info never affects the score)
export function check(category, id, title, status, detail, fix = null, weight = 1) {
  return { category, id, title, status, detail, fix, weight };
}

export const PLACEHOLDER_TITLES = [/^vite \+/i, /^react app$/i, /^untitled/i, /^home$/i, /^document$/i, /^my app$/i, /^next\.js/i, /^create next app$/i, /^index$/i, /^welcome$/i, /^new tab$/i];
