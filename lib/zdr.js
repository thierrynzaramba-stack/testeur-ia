// Identifiants des modèles qui ont au moins un fournisseur « zéro conservation »
// (liste publiée par OpenRouter). Renvoie null si la liste est indisponible.
export async function zdrModelIds(key) {
  try {
    const r = await fetch('https://openrouter.ai/api/v1/endpoints/zdr',
      key ? { headers: { Authorization: `Bearer ${key}` } } : {});
    if (!r.ok) return null;
    const json = await r.json();
    const ids = new Set();
    for (const e of json.data || []) {
      const id = e?.model_id || e?.model;
      if (typeof id === 'string') ids.add(id);
    }
    return ids.size ? ids : null;
  } catch {
    return null;
  }
}
