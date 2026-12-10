// Liste des modèles de lecture (synthèse vocale) d'OpenRouter, avec leurs voix.
// zdr = au moins un fournisseur qui ne conserve pas les données.
import { zdrModelIds } from '../lib/zdr.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function speechParams(ep) {
  const outs = Array.isArray(ep?.output_modalities) ? ep.output_modalities : [];
  const speech = outs.find((o) => o && typeof o === 'object' && o.supported_parameters) || {};
  return {
    sp: speech.supported_parameters || ep?.supported_parameters || {},
    langs: Array.isArray(speech.languages) ? speech.languages : [],
  };
}

export function buildVoices(list, zdrIds = null) {
  const out = [];
  for (const m of list) {
    if (!m || typeof m.id !== 'string') continue;
    const voices = new Set();
    const formats = new Set();
    const langs = new Set();
    let open = false;
    let instructions = false;
    let smin = null;
    let smax = null;
    for (const ep of Array.isArray(m.endpoints) ? m.endpoints : []) {
      const { sp, langs: l } = speechParams(ep);
      l.forEach((x) => langs.add(x));
      const v = sp.voice;
      if (v?.type === 'enum' && Array.isArray(v.values)) {
        for (const x of v.values) if (typeof x === 'string' && x) voices.add(x);
      } else open = true;
      if (Array.isArray(sp.response_format?.values)) sp.response_format.values.forEach((f) => formats.add(f));
      if (sp.speed?.type === 'range' && num(sp.speed.min) != null && num(sp.speed.max) != null) {
        smin = smin == null ? sp.speed.min : Math.max(smin, sp.speed.min);
        smax = smax == null ? sp.speed.max : Math.min(smax, sp.speed.max);
      }
      if (sp.instructions) instructions = true;
    }
    // Le navigateur sait jouer le MP3 et le WAV ; le PCM brut est écarté
    const format = formats.has('mp3') ? 'mp3' : formats.has('wav') ? 'wav' : formats.size ? null : 'mp3';
    if (!format) continue;
    out.push({
      id: m.id,
      name: m.name || m.id,
      voices: [...voices].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' })),
      openVoice: voices.size === 0,
      format,
      speed: smin != null && smax != null && smin < smax ? { min: smin, max: smax } : null,
      instructions,
      langs: [...langs],
      zdr: zdrIds ? zdrIds.has(m.id) : null,
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  return out;
}

export default async function handler(req, res) {
  const url = 'https://openrouter.ai/api/v1/audio/speech/models';
  const key = process.env.OPENROUTER_API_KEY;
  try {
    const zdrPromise = zdrModelIds(key);
    let r = key ? await fetch(url, { headers: { Authorization: `Bearer ${key}` } }) : null;
    if (!r || !r.ok) r = await fetch(url);
    if (!r.ok) throw new Error(`OpenRouter a répondu ${r.status}`);
    const json = await r.json();
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=86400');
    res.status(200).json({ models: buildVoices(json.data || [], await zdrPromise) });
  } catch (e) {
    res.status(502).json({ error: `Liste des voix indisponible : ${e.message}`, models: [] });
  }
}
