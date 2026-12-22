// eBay Marketplace Account Deletion endpoint for Celestial Vault Sales (a Cloudflare Worker).
//
// eBay requires every Production keyset to receive "this eBay user deleted their account" notifications.
// GET ?challenge_code=… : reply 200 {"challengeResponse": sha256_hex(challengeCode + VERIFICATION_TOKEN + ENDPOINT)}
// POST (a notification): acknowledge with 204. The dashboard never stores eBay users' personal data (no
// buyer names, usernames, emails or addresses; only order numbers, items and amounts on your own PC), so
// there is nothing to delete.
//
// Settings (Cloudflare › the Worker › Settings › Variables and Secrets):
//   ENDPOINT            text   the exact URL you enter in eBay, e.g. https://cv-ebay.yourname.workers.dev
//   VERIFICATION_TOKEN  secret 32–80 characters: letters, numbers, _ and -

const TOKEN_RE = /^[A-Za-z0-9_-]{32,80}$/;

async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET') {
      const code = url.searchParams.get('challenge_code');
      if (code && code.length > 512) return new Response('Bad request', { status: 400 });
      if (!code) return new Response('Celestial Vault eBay endpoint is running.', { status: 200, headers: { 'content-type': 'text/plain' } });
      if (!TOKEN_RE.test(env.VERIFICATION_TOKEN || '') || !env.ENDPOINT) {
        return new Response('Endpoint not configured: set ENDPOINT and VERIFICATION_TOKEN.', { status: 500 });
      }
      const challengeResponse = await sha256hex(code + env.VERIFICATION_TOKEN + env.ENDPOINT);
      return new Response(JSON.stringify({ challengeResponse }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (request.method === 'POST') {
      // Acknowledge without reading the body: nothing is stored or forwarded, so the
      // request has no side effect and needs no auth. Not reading it also means a large
      // or chunked body costs nothing.
      return new Response(null, { status: 204 });
    }
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST' } });
  },
};
