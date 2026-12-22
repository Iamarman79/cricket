// Crease AI coach endpoint. Forwards one request to Claude through Vercel AI Gateway.
// Nothing is stored here. Access is limited to people who have the app code.
const MAX_INPUT = 120000;
const hits = new Map();
const blockedAt = new Map(); // model -> time the account was refused it (checked again after 10 min)

// Pull one JSON object out of a model reply (strips code fences and stray text). null if it can't be read.
function cleanJSON(t) {
  const m = String(t || '').replace(/```(json)?/gi, '').trim();
  const a = m.indexOf('{'), b = m.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  const tryParse = x => { try { return JSON.stringify(JSON.parse(x)); } catch { return null; } };
  return tryParse(m.slice(a, b + 1)) || tryParse(m.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1'));
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

  // One or more app codes, comma separated (one per tester group if needed).
  const codes = String(process.env.CREASE_CODE || '').split(',').map(c => c.trim().toUpperCase()).filter(Boolean);
  const given = String(req.headers['x-crease-code'] || '').trim().toUpperCase();
  if (codes.length && !codes.includes(given)) return res.status(401).json({ error: 'code' });

  // simple per-instance rate limit: 30 requests a minute per IP
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0] || 'x';
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (list.length >= 30) return res.status(429).json({ error: 'rate' });
  list.push(now); hits.set(ip, list);

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const { input, images = [], json } = body || {};
  if (typeof input !== 'string' || !input || input.length > MAX_INPUT) return res.status(400).json({ error: 'input' });
  const imgs = (Array.isArray(images) ? images : []).filter(u => typeof u === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(u)).slice(0, 4);

  const token = process.env.AI_GATEWAY_API_KEY || req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN;
  if (!token) return res.status(500).json({ error: 'config' });

  const content = [
    ...imgs.map(url => ({ type: 'image_url', image_url: { url } })),
    { type: 'text', text: input + (json ? '\n\nReply with valid JSON only. No code fences, no extra text.' : '') }
  ];
  // Best model first. If the account can't use it (free tier, no credit), fall back to
  // models the AI Gateway free tier allows, so the coach keeps working.
  // Free-tier models each have a small per-minute limit, so several are listed; a busy one passes to the next.
  const ALL = [...new Set([process.env.CREASE_MODEL, 'anthropic/claude-sonnet-5.5', 'google/gemini-2.5-flash', 'openai/gpt-5.2', 'openai/gpt-5-mini', 'google/gemini-2.5-flash-lite'].filter(Boolean))];
  const now2 = Date.now();
  let models = ALL.filter(m => !(blockedAt.get(m) > now2 - 600000));
  if (body.model && ALL.includes(body.model)) models = [body.model]; // for testing one model
  if (!models.length) models = ALL;
  try {
    let blocked = false, badJson = false, busy = false;
    // a JSON request that comes back unreadable is tried again once on the same model (without strict mode), then on the next
    const order = models.flatMap(m => json ? [[m, true], [m, false]] : [[m, false]]);
    const skip = new Set();
    for (const [model, strict] of order) {
      if (skip.has(model)) continue;
      const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 8000, messages: [{ role: 'user', content }], ...(strict ? { response_format: { type: 'json_object' } } : {}) })
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        let text = (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '';
        if (json) {
          const clean = cleanJSON(text);
          if (clean == null) { console.error('bad json from', model, d.choices && d.choices[0] && d.choices[0].finish_reason, String(text).slice(0, 300)); badJson = true; continue; }
          text = clean;
        }
        return res.status(200).json({ text, model });
      }
      console.error('gateway error', model, r.status, d && d.error && d.error.message);
      if (r.status === 401 || r.status === 402 || r.status === 403) { blocked = true; skip.add(model); blockedAt.set(model, Date.now()); continue; }
      if (r.status === 429 || r.status >= 500) { busy = true; skip.add(model); continue; }
      if (strict && r.status === 400) continue; // model may not take response_format; try again without it
      skip.add(model); // any other error: try the next model
    }
    if (busy) return res.status(429).json({ error: 'rate' });
    return res.status(blocked && !badJson ? 503 : 502).json({ error: blocked && !badJson ? 'ai_off' : 'ai' });
  } catch (e) {
    console.error('coach failed', e && e.message);
    return res.status(502).json({ error: 'ai' });
  }
};
