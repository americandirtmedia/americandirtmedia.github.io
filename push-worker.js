// Free Cloudflare Worker + KV Web Push Backend for American Dirt™
// Endpoints: POST /subscribe, POST /unsubscribe, GET /stats, POST /send
import webpush from 'web-push';

function corsHeaders(env, origin) {
  const allowed = env.ALLOWED_ORIGIN || '*';
  const match = allowed === '*' || origin === allowed ? (origin || allowed) : allowed;
  return {
    'Access-Control-Allow-Origin': match,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function jsonResp(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

async function hashEndpoint(endpoint) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

function isAuthed(req, env) {
  const auth = req.headers.get('Authorization') || '';
  return Boolean(env.ADMIN_SECRET) && auth === `Bearer ${env.ADMIN_SECRET}`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const cors = corsHeaders(env, origin);

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname === '/subscribe' && req.method === 'POST') {
      try {
        const sub = await req.json();
        if (!sub || typeof sub.endpoint !== 'string' || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
          return jsonResp({ error: 'Invalid PushSubscription' }, 400, cors);
        }
        const id = 'sub:' + await hashEndpoint(sub.endpoint);
        await env.SUBS_KV.put(id, JSON.stringify({ sub, createdAt: new Date().toISOString() }));
        return jsonResp({ ok: true, id }, 200, cors);
      } catch (e) {
        return jsonResp({ error: 'Bad JSON payload' }, 400, cors);
      }
    }

    if (url.pathname === '/unsubscribe' && req.method === 'POST') {
      try {
        const { endpoint } = await req.json();
        if (!endpoint) return jsonResp({ error: 'Missing endpoint' }, 400, cors);
        await env.SUBS_KV.delete('sub:' + await hashEndpoint(endpoint));
        return jsonResp({ ok: true }, 200, cors);
      } catch (e) {
        return jsonResp({ error: 'Bad JSON payload' }, 400, cors);
      }
    }

    if (url.pathname === '/stats' && req.method === 'GET') {
      if (!isAuthed(req, env)) return jsonResp({ error: 'Unauthorized' }, 401, cors);
      const list = await env.SUBS_KV.list({ prefix: 'sub:' });
      return jsonResp({ ok: true, count: list.keys.length, truncated: !list.list_complete }, 200, cors);
    }

    if (url.pathname === '/send' && req.method === 'POST') {
      if (!isAuthed(req, env)) return jsonResp({ error: 'Unauthorized' }, 401, cors);
      if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
        return jsonResp({ error: 'VAPID keys not configured' }, 500, cors);
      }
      webpush.setVapidDetails(env.VAPID_SUBJECT || 'mailto:AmericanDirtMedia@gmail.com', env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
      const payload = await req.json();
      const msg = JSON.stringify({
        title: payload.title || 'American Dirt™ Alert',
        body: payload.body || 'New 2027 schedule update available.',
        url: payload.url || './',
      });

      let sent = 0, removed = 0, failed = 0, cursor;
      do {
        const page = await env.SUBS_KV.list({ prefix: 'sub:', cursor });
        for (const k of page.keys) {
          const rec = await env.SUBS_KV.get(k.name, 'json');
          if (!rec || !rec.sub) continue;
          try {
            await webpush.sendNotification(rec.sub, msg);
            sent++;
          } catch (err) {
            if (err && (err.statusCode === 404 || err.statusCode === 410)) {
              await env.SUBS_KV.delete(k.name);
              removed++;
            } else {
              failed++;
            }
          }
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);

      return jsonResp({ ok: true, sent, removed, failed }, 200, cors);
    }

    return jsonResp({ error: 'Not found' }, 404, cors);
  },
};
