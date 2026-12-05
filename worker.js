// Cloudflare Pages advanced-mode worker: serves the site + a tiny private API.
// Needs: KV binding named DIARY, and a secret/variable named ADMIN_PASSWORD.
const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' };

function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function allowed(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const given = request.headers.get('x-admin-password') || '';
  if (same(given, env.ADMIN_PASSWORD)) return true;
  await new Promise(r => setTimeout(r, 800)); // slow down guessing
  return false;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/data') {
      if (!env.DIARY) return new Response('{"error":"KV binding DIARY missing"}', { status: 500, headers: JSON_HEADERS });
      if (request.method === 'GET') {
        const v = await env.DIARY.get('state');
        return new Response(v || 'null', { headers: JSON_HEADERS });
      }
      if (request.method === 'POST') {
        if (!(await allowed(request, env))) return new Response('{"error":"unauthorized"}', { status: 401, headers: JSON_HEADERS });
        const body = await request.text();
        if (body.length > 24000000) return new Response('{"error":"too large"}', { status: 413, headers: JSON_HEADERS });
        try { const j = JSON.parse(body); if (!j || !j.logs || !Array.isArray(j.posts)) throw 0; }
        catch (e) { return new Response('{"error":"bad data"}', { status: 400, headers: JSON_HEADERS }); }
        await env.DIARY.put('state', body);
        return new Response('{"ok":true}', { headers: JSON_HEADERS });
      }
      return new Response('Method not allowed', { status: 405 });
    }

    if (url.pathname === '/api/auth' && request.method === 'POST') {
      return (await allowed(request, env))
        ? new Response('{"ok":true}', { headers: JSON_HEADERS })
        : new Response('{"error":"unauthorized"}', { status: 401, headers: JSON_HEADERS });
    }

    return env.ASSETS.fetch(request);
  }
};

