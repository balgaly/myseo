// Network helpers: fetch with timeout, optional proxy support, and a browser-like user agent.
import { setGlobalDispatcher, EnvHttpProxyAgent } from 'undici';

if (process.env.HTTPS_PROXY || process.env.https_proxy) {
  setGlobalDispatcher(new EnvHttpProxyAgent());
}

export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 myseo/0.1 (+https://github.com/balgaly/myseo)';

export async function fetchText(url, { ua = BROWSER_UA, timeout = 20000, method = 'GET', redirect = 'follow' } = {}) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      redirect,
      signal: ctrl.signal,
      headers: { 'user-agent': ua, accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'accept-language': 'en' },
    });
    const text = method === 'HEAD' ? '' : await res.text();
    return {
      ok: res.ok,
      status: res.status,
      url: res.url || url,
      redirected: res.redirected,
      headers: Object.fromEntries(res.headers.entries()),
      text,
      ms: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, status: 0, url, error: err.name === 'AbortError' ? 'timeout' : err.message, text: '', headers: {}, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? 120000);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const body = await res.text();
    let json;
    try { json = JSON.parse(body); } catch { json = null; }
    if (!res.ok) {
      const msg = json?.error?.message || json?.error || body.slice(0, 300);
      throw new Error(`${res.status} from ${new URL(url).host}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}
