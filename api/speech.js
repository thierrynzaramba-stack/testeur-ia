// Relais de lecture vocale vers OpenRouter : texte -> audio (MP3 ou WAV),
// renvoyé au fil de l'eau. Rien n'est enregistré.

function sendError(res, status, message) {
  res.status(status).json({ error: message });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendError(res, 405, 'Méthode non autorisée');

  const password = process.env.ACCESS_PASSWORD;
  if (password && req.headers['x-access-password'] !== password) {
    return sendError(res, 401, 'Mot de passe incorrect');
  }
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return sendError(res, 500, 'Variable OPENROUTER_API_KEY absente dans Vercel');

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const model = typeof body?.model === 'string' ? body.model.trim() : '';
  const input = typeof body?.input === 'string' ? body.input.trim() : '';
  if (!model || !input) return sendError(res, 400, 'Modèle ou texte manquant');
  if (input.length > 4000) return sendError(res, 413, 'Morceau de texte trop long');

  const format = body.format === 'wav' ? 'wav' : 'mp3';
  const payload = { model, input, response_format: format };
  if (typeof body.voice === 'string' && body.voice.trim()) payload.voice = body.voice.trim();
  const speed = Number(body.speed);
  if (Number.isFinite(speed) && speed !== 1 && speed >= 0.25 && speed <= 4) payload.speed = speed;
  if (typeof body.instructions === 'string' && body.instructions.trim()) {
    payload.instructions = body.instructions.trim().slice(0, 1000);
  }

  // zdr : n'utiliser que des fournisseurs qui ne conservent pas les données
  if (body.zdr === true) payload.provider = { zdr: true };

  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });

  let upstream;
  try {
    upstream = await fetch('https://openrouter.ai/api/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': `https://${req.headers.host || 'localhost'}`,
        'X-Title': 'Testeur IA',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (e) {
    if (controller.signal.aborted) return res.end();
    return sendError(res, 502, `OpenRouter injoignable : ${e.message}`);
  }

  if (!upstream.ok) {
    const text = await upstream.text().catch(() => '');
    let message = text.slice(0, 500) || `Erreur OpenRouter ${upstream.status}`;
    try { message = JSON.parse(text).error?.message || message; } catch {}
    return sendError(res, upstream.status, message);
  }

  res.writeHead(200, {
    'Content-Type': upstream.headers.get('content-type') || (format === 'wav' ? 'audio/wav' : 'audio/mpeg'),
    'Cache-Control': 'no-store',
  });
  try {
    for await (const chunk of upstream.body) res.write(chunk);
  } catch {
    // coupure (Stop) : on ferme proprement
  }
  res.end();
}
