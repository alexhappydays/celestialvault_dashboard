'use strict';
// HTTPS JSON requests with a timeout. Reads (GET, or a POST marked read:true such as GraphQL queries) are
// retried on 429 / 5xx / network errors with backoff; writes are sent once.
class HttpError extends Error {
  constructor(message, { status = null, body = null, retryAfterMs = null } = {}) {
    super(message);
    Object.assign(this, { name: 'HttpError', status, body, retryAfterMs });
  }
}

function makeHttp({ fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  return async function request(url, { method = 'GET', headers = {}, body = null, form = null, timeoutMs = 20000, read = method === 'GET', retries = 3 } = {}) {
    if (!/^https:\/\//.test(url)) throw new HttpError('only https URLs are allowed');
    let attempt = 0;
    for (;;) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      let res, text;
      try {
        const init = { method, headers: { Accept: 'application/json', ...headers }, signal: ctl.signal };
        if (form) { init.body = new URLSearchParams(form).toString(); init.headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
        else if (body != null) { init.body = typeof body === 'string' ? body : JSON.stringify(body); init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json'; }
        res = await fetchImpl(url, init);
        text = await res.text();
      } catch (e) {
        clearTimeout(timer);
        if (read && attempt < retries) { attempt++; await sleep(1000 * 2 ** attempt); continue; }
        throw new HttpError(`network: ${e.name === 'AbortError' ? 'timed out' : e.message}`);
      }
      clearTimeout(timer);
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      if (res.ok) return data;
      const ra = Number(res.headers && res.headers.get && res.headers.get('retry-after'));
      const retryAfterMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : null;
      if (read && (res.status === 429 || res.status >= 500) && attempt < retries) { attempt++; await sleep(retryAfterMs || 1000 * 2 ** attempt); continue; }
      const msg = data && typeof data === 'object' ? (data.errors ? JSON.stringify(data.errors) : data.error_description || data.error || data.message || '') : String(text || '');
      throw new HttpError(`HTTP ${res.status}: ${String(msg).slice(0, 300)}`, { status: res.status, body: data, retryAfterMs });
    }
  };
}

module.exports = { makeHttp, HttpError };
