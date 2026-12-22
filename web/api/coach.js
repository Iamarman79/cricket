// Crease AI coach endpoint. Forwards one request to Claude through Vercel AI Gateway.
// Nothing is stored here. Access is limited to people who have the app code.
const MAX_INPUT = 120000;
const hits = new Map();
let lastGood = null; // model that last worked on this instance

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
  const models = [...new Set([process.env.CREASE_MODEL, 'anthropic/claude-sonnet-5.5', 'google/gemini-2.5-flash', 'openai/gpt-5.2'].filter(Boolean))];
  const start = models.includes(lastGood) ? models.indexOf(lastGood) : 0;
  try {
    let blocked = false;
    for (const model of models.slice(start)) {
      const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 4000, messages: [{ role: 'user', content }] })
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        lastGood = model;
        let text = (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '';
        if (json) text = text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
        return res.status(200).json({ text, model });
      }
      console.error('gateway error', model, r.status, d && d.error && d.error.message);
      if (r.status === 401 || r.status === 402 || r.status === 403) { blocked = true; continue; }
      return res.status(r.status === 429 ? 429 : 502).json({ error: 'ai' });
    }
    return res.status(blocked ? 503 : 502).json({ error: blocked ? 'ai_off' : 'ai' });
  } catch (e) {
    console.error('coach failed', e && e.message);
    return res.status(502).json({ error: 'ai' });
  }
};
