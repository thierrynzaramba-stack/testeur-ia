// Onglet « Business » : 6 modèles analysent une idée (forces, faiblesses, risques),
// on fusionne les doublons, chaque modèle note chaque point, on fait la moyenne,
// puis on cherche des solutions aux problèmes les plus graves, un par un.
// Rien n'est enregistré côté serveur : tout disparaît au rafraîchissement
// (seul le choix des 6 modèles est gardé dans le navigateur).

(() => {
  const DEFAULT_MODELS = [
    'anthropic/claude-fable-5.2',
    'openai/gpt-6.3-astra',
    'google/gemini-4-neon',
    'moonshotai/kimi-k3.1-pro',
    'x-ai/grok-4.7',
    'qwen/qwen4-max',
  ];
  const CALL_TIMEOUT = 12 * 60 * 1000;
  const TYPES = { force: 'Force', faiblesse: 'Faiblesse', risque: 'Risque', solution: 'Solution' };

  let biz = null;       // analyse en cours / terminée
  let busy = false;
  let ctrl = null;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const fmt = (n, d = 1) => (n == null || Number.isNaN(n) ? '–' : n.toFixed(d).replace('.', ','));
  const short = (id) => (byId.get(id)?.name || id).replace(/^[^:]+:\s*/, '');
  const money = (n) => (n < 0.01 && n > 0 ? '< 0,01' : n.toFixed(2).replace('.', ',')) + ' $';

  // ---------- Choix des 6 modèles ----------
  function chosenModels() {
    return [...document.querySelectorAll('.biz-model')].map((s) => s.value).filter(Boolean);
  }
  function fillModelSelects() {
    let saved = [];
    try { saved = JSON.parse(load('testeur-ia-biz-models') || '[]'); } catch {}
    const box = $('bizModels');
    box.innerHTML = '';
    const sorted = [...MODELS].sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
    for (let i = 0; i < 6; i++) {
      const wanted = saved[i] || DEFAULT_MODELS[i];
      const lab = el('label', 'biz-slot');
      lab.append(el('span', 'biz-num', String(i + 1) + (i === 0 ? ' · secrétaire' : '')));
      const sel = el('select', 'biz-model');
      if (!byId.has(wanted)) {
        const o = el('option', null, wanted + ' (indisponible ?)');
        o.value = wanted;
        sel.appendChild(o);
      }
      for (const m of sorted) {
        const o = el('option', null, m.name + (m.zdr ? ' 🔒' : ''));
        o.value = m.id;
        sel.appendChild(o);
      }
      sel.value = wanted;
      sel.addEventListener('change', () => store('testeur-ia-biz-models', JSON.stringify(chosenModels())));
      lab.append(sel);
      box.appendChild(lab);
    }
    $('bizModelsSummary').textContent = chosenModels().map(short).join(' · ');
  }
  $('bizModels').addEventListener('change', () => { $('bizModelsSummary').textContent = chosenModels().map(short).join(' · '); });
  document.addEventListener('models-loaded', fillModelSelects);
  $('bizReset').addEventListener('click', () => {
    store('testeur-ia-biz-models', null);
    fillModelSelects();
  });

  // ---------- Appel d'un modèle (réutilise /api/chat) ----------
  async function callModel(model, messages, { web = false } = {}) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), CALL_TIMEOUT);
    const onStop = () => timeout.abort();
    ctrl?.signal.addEventListener('abort', onStop);
    try {
      let r;
      for (let attempt = 0; attempt < 3; attempt++) {
        r = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Access-Password': load('testeur-ia-pwd') || '' },
          body: JSON.stringify({ model, messages, web, zdr: byId.get(model)?.zdr === true }),
          signal: timeout.signal,
        });
        if (r.status !== 401 || attempt === 2) break;
        await askPassword();
      }
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Erreur ${r.status}`);
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '', text = '', cost = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          let j;
          try { j = JSON.parse(data); } catch { continue; }
          if (j.error) throw new Error(j.error.message || 'Erreur pendant la réponse');
          const d = j.choices?.[0]?.delta;
          if (d?.content) text += d.content;
          if (typeof j.usage?.cost === 'number') cost = j.usage.cost;
        }
      }
      return { text, cost };
    } catch (e) {
      if (e.name === 'AbortError') throw new Error(ctrl?.signal.aborted ? 'Arrêté' : 'Trop long, abandonné');
      throw e;
    } finally {
      clearTimeout(timer);
      ctrl?.signal.removeEventListener('abort', onStop);
    }
  }

  // Extrait un objet JSON d'une réponse (tolère texte autour et blocs ```json)
  function parseJSON(text) {
    const t = text.replace(/```(?:json)?/gi, '');
    const start = t.indexOf('{');
    const end = t.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('Réponse sans JSON');
    const raw = t.slice(start, end + 1);
    try { return JSON.parse(raw); } catch {}
    try { return JSON.parse(raw.replace(/,\s*([}\]])/g, '$1')); } catch {}
    throw new Error('JSON illisible');
  }

  // ---------- Affichage de la progression ----------
  function addCost(c) {
    biz.cost += c || 0;
    $('bizCost').textContent = 'Coût : ' + money(biz.cost);
  }
  function stepBlock(title) {
    const box = el('div', 'biz-step');
    box.append(el('div', 'biz-step-title', title));
    const chips = el('div', 'biz-chips');
    box.append(chips);
    $('bizSteps').appendChild(box);
    box.scrollIntoView({ block: 'nearest' });
    return {
      chip(model) {
        const c = el('span', 'chip wait', short(model));
        chips.appendChild(c);
        const t0 = performance.now();
        return {
          run() { c.className = 'chip run'; c.textContent = short(model) + ' …'; },
          ok() { c.className = 'chip ok'; c.textContent = `✓ ${short(model)} · ${fmt((performance.now() - t0) / 1000, 0)} s`; },
          retry() { c.className = 'chip run'; c.textContent = short(model) + ' … 2e essai'; },
          fail(msg) { c.className = 'chip ko'; c.textContent = `✗ ${short(model)}`; c.title = msg; },
        };
      },
      done(text) { box.append(el('div', 'biz-step-note', text)); },
      errors(list) { box.append(el('div', 'biz-step-err', 'Échecs : ' + list.join(' · '))); },
    };
  }

  // Lance le même travail sur plusieurs modèles en parallèle ; garde les réussites
  // En cas d'échec, chaque modèle a droit à un second essai.
  async function onAll(models, step, work) {
    const chips = models.map((m) => step.chip(m));
    const errors = [];
    const results = await Promise.allSettled(models.map(async (m, i) => {
      chips[i].run();
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const out = await work(m);
          chips[i].ok();
          return { model: m, out };
        } catch (e) {
          if (attempt === 2 || ctrl.signal.aborted) {
            chips[i].fail(e.message);
            errors.push(`${short(m)} : ${e.message}`);
            throw e;
          }
          chips[i].retry();
          await new Promise((r) => setTimeout(r, 3000 + i * 500));
        }
      }
    }));
    if (errors.length && !ctrl.signal.aborted) step.errors(errors);
    return results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  }

  // Appel + JSON, avec coût
  async function askJSON(model, system, user, opts) {
    const { text, cost } = await callModel(model, [{ role: 'system', content: system }, { role: 'user', content: user }], opts);
    addCost(cost);
    return parseJSON(text);
  }

  // Le secrétaire (modèle 1) fusionne ; s'il échoue, le suivant prend le relais
  async function secretary(step, system, user, models) {
    for (const m of models) {
      const c = step.chip(m);
      c.run();
      try {
        const out = await askJSON(m, system, user);
        c.ok();
        return out;
      } catch (e) {
        c.fail(e.message);
        if (ctrl.signal.aborted) throw e;
        step.errors([`${short(m)} : ${e.message}`]);
      }
    }
    return null;
  }

  // ---------- Consignes ----------
  const SYS_ANALYSTE = 'Tu es un analyste business senior, exigeant, honnête et concret. Tu ne flattes pas l\'auteur de l\'idée. Tu réponds toujours en français.';
  const SYS_SECRETAIRE = 'Tu es un secrétaire de séance rigoureux. Tu fusionnes des listes sans rien inventer ni rien perdre. Tu réponds toujours en français.';
  const SYS_JURE = 'Tu es un membre d\'un jury d\'investisseurs expérimentés. Tu notes avec exigence et tu utilises toute l\'échelle de 0 à 10.';
  const JSON_ONLY = 'Réponds UNIQUEMENT avec un objet JSON valide, sans aucun texte avant ou après.';

  function promptAnalyse(idea) {
    return `Idée à analyser :\n"""\n${idea}\n"""\n\nCherche sur internet ce qui est utile (marché, concurrents, prix pratiqués, réglementation, chiffres récents), puis établis le tableau des forces, faiblesses et risques de cette idée.\n${JSON_ONLY} Format :\n{"forces":[{"titre":"…","detail":"…"}],"faiblesses":[{"titre":"…","detail":"…"}],"risques":[{"titre":"…","detail":"…"}]}\nRègles : 3 à 8 éléments par catégorie ; titre de 3 à 10 mots ; détail de 1 à 3 phrases concrètes, avec chiffres, exemples ou sources quand tu en as.`;
  }

  function promptFusion(idea, lists, kind) {
    const blocs = lists.map((l, i) => `Expert ${i + 1} :\n` + l.map((x) => `- [${x.type}] ${x.titre} — ${x.detail}`).join('\n')).join('\n\n');
    const types = kind === 'solution' ? '"solution"' : '"force", "faiblesse" ou "risque"';
    return `Idée : """${idea}"""\n\nVoici les ${kind === 'solution' ? 'solutions proposées' : 'analyses'} de ${lists.length} experts.\n\n${blocs}\n\nFusionne ces listes : regroupe les éléments qui disent la même chose (même avec des mots différents) en un seul, avec le titre le plus clair et un détail qui reprend le meilleur de chacun. Ne supprime aucune idée distincte et n'en invente aucune.${kind === 'solution' ? '' : ' Garde la catégorie de chaque élément ; si les experts hésitent entre faiblesse et risque, choisis la plus juste.'}\n${JSON_ONLY} Format :\n{"items":[{"type":${types},"titre":"…","detail":"…","experts":[1,3]}]}\n« experts » = numéros des experts qui ont cité cet élément.`;
  }

  function promptNotes(idea, items, kind) {
    const liste = items.map((x) => `${x.id} [${x.type}] ${x.titre} — ${x.detail}`).join('\n');
    const regle = kind === 'solution'
      ? 'Pour chaque SOLUTION : 10 = solution superbe (efficace, réaliste, peu coûteuse, rapide à mettre en place), 0 = inutile ou irréaliste.'
      : 'Pour une FORCE : 10 = force exceptionnelle, décisive pour le succès ; 0 = sans valeur.\nPour une FAIBLESSE ou un RISQUE : 10 = problème très grave, potentiellement fatal pour le projet ; 0 = négligeable.';
    const pb = kind === 'solution' && biz.currentProblem ? `Problème à résoudre : ${biz.currentProblem.titre} — ${biz.currentProblem.detail}\n` : '';
    return `Idée : """${idea}"""\n${pb}\nNote chaque élément de 0 à 10.\n${regle}\n\nÉléments :\n${liste}\n\n${JSON_ONLY} Format : {"notes":{"${items[0].id}":7, …}} avec une note pour chaque identifiant.`;
  }

  function promptSolutions(idea, problem) {
    const autres = biz.items.filter((x) => x.type !== 'force' && x.id !== problem.id).slice(0, 8).map((x) => '- ' + x.titre).join('\n');
    const forces = biz.items.filter((x) => x.type === 'force').slice(0, 8).map((x) => '- ' + x.titre).join('\n');
    return `Idée : """${idea}"""\n\nProblème à résoudre (gravité moyenne ${fmt(problem.avg)}/10) :\n${problem.titre} — ${problem.detail}\n\nPour contexte, forces de l'idée :\n${forces || '- (aucune)'}\nAutres problèmes :\n${autres || '- (aucun)'}\n\nCherche sur internet si c'est utile (exemples réels, prestataires, coûts), puis propose 2 à 5 solutions concrètes et réalistes à CE problème, avec si possible coût, délai et exemple.\n${JSON_ONLY} Format :\n{"solutions":[{"titre":"…","detail":"…"}]}`;
  }

  // ---------- Notation et moyennes ----------
  async function scoreItems(step, models, items, kind) {
    const ok = await onAll(models, step, async (m) => {
      const out = await askJSON(m, SYS_JURE, promptNotes(biz.idea, items, kind));
      const notes = out.notes || out;
      const clean = {};
      for (const x of items) {
        const v = Number(notes[x.id]);
        if (Number.isFinite(v)) clean[x.id] = Math.max(0, Math.min(10, v));
      }
      if (!Object.keys(clean).length) throw new Error('Aucune note lisible');
      return clean;
    });
    for (const x of items) {
      x.notes = {};
      for (const r of ok) if (r.out[x.id] != null) x.notes[r.model] = r.out[x.id];
      const vals = Object.values(x.notes);
      x.avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      x.spread = vals.length ? Math.max(...vals) - Math.min(...vals) : null;
    }
    return ok.length;
  }

  function normalizeList(arr, type) {
    return (Array.isArray(arr) ? arr : [])
      .filter((x) => x && (x.titre || x.title))
      .map((x) => ({ type, titre: String(x.titre || x.title).trim(), detail: String(x.detail || x.description || '').trim() }));
  }

  // ---------- Étape 1 à 4 : analyse complète ----------
  async function runAnalysis() {
    const idea = $('bizIdea').value.trim();
    if (!idea) return bizStatus('Décris d\'abord ton idée.', true);
    const models = chosenModels();
    if (models.length < 2) return bizStatus('Il faut au moins 2 modèles.', true);

    biz = { idea, models, items: [], cost: 0, solutions: {}, done: new Set(), currentProblem: null };
    $('bizSteps').innerHTML = '';
    $('bizResults').innerHTML = '';
    $('bizCost').textContent = 'Coût : 0,00 $';
    setBusy(true);
    try {
      // 1. Analyse indépendante, avec recherche sur internet
      const s1 = stepBlock('1. Analyse de l\'idée (avec recherche sur internet)');
      const analyses = await onAll(models, s1, async (m) => {
        const out = await askJSON(m, SYS_ANALYSTE, promptAnalyse(idea), { web: true });
        const list = [...normalizeList(out.forces, 'force'), ...normalizeList(out.faiblesses, 'faiblesse'), ...normalizeList(out.risques, 'risque')];
        if (!list.length) throw new Error('Tableau vide');
        return list;
      });
      if (analyses.length < 2) throw new Error('Moins de 2 modèles ont répondu à l\'analyse.');
      const total = analyses.reduce((n, a) => n + a.out.length, 0);
      s1.done(`${analyses.length} analyses reçues, ${total} éléments au total.`);

      // 2. Fusion des doublons par le secrétaire
      const s2 = stepBlock('2. Mise en commun et suppression des doublons');
      const fused = await secretary(s2, SYS_SECRETAIRE, promptFusion(idea, analyses.map((a) => a.out), 'analyse'), [...analyses.map((a) => a.model)]);
      let items = fused ? ['force', 'faiblesse', 'risque'].flatMap((t) => normalizeList((fused.items || []).filter((x) => x.type === t), t)) : [];
      if (!items.length) {
        items = analyses.flatMap((a) => a.out);
        s2.done('Fusion impossible : tous les éléments sont gardés tels quels.');
      } else s2.done(`${total} éléments → ${items.length} après fusion.`);
      let f = 0, p = 0;
      for (const x of items) x.id = x.type === 'force' ? 'F' + (++f) : 'P' + (++p);
      biz.items = items;

      // 3. Chaque modèle note chaque point
      const s3 = stepBlock('3. Notation de chaque point par chaque modèle (0 à 10)');
      const n = await scoreItems(s3, models, items, 'analyse');
      if (!n) throw new Error('Aucun modèle n\'a pu noter.');
      s3.done(`${n} jurés ont noté. Moyennes calculées.`);

      renderResults();
      bizStatus('Analyse terminée. Lance la recherche de solutions sur le problème le plus grave.');
    } catch (e) {
      bizStatus(ctrl.signal.aborted ? 'Arrêté.' : e.message, !ctrl.signal.aborted);
      if (biz.items.length) renderResults();
    } finally {
      setBusy(false);
    }
  }

  // ---------- Étape 5 : solutions pour un problème ----------
  async function runSolutions(problemId) {
    if (busy || !biz) return;
    const problem = biz.items.find((x) => x.id === problemId);
    if (!problem) return;
    biz.currentProblem = problem;
    setBusy(true);
    try {
      const models = biz.models;
      const sA = stepBlock(`Solutions pour ${problem.id} : ${problem.titre}`);
      const props = await onAll(models, sA, async (m) => {
        const out = await askJSON(m, SYS_ANALYSTE, promptSolutions(biz.idea, problem), { web: true });
        const list = normalizeList(out.solutions, 'solution');
        if (!list.length) throw new Error('Aucune solution');
        return list;
      });
      if (!props.length) throw new Error('Aucun modèle n\'a proposé de solution.');
      const total = props.reduce((n, a) => n + a.out.length, 0);

      const sB = stepBlock(`Mise en commun des solutions (${problem.id})`);
      const fused = await secretary(sB, SYS_SECRETAIRE, promptFusion(biz.idea, props.map((a) => a.out), 'solution'), props.map((a) => a.model));
      let sols = fused ? normalizeList(fused.items, 'solution') : [];
      if (!sols.length) sols = props.flatMap((a) => a.out);
      sols.forEach((s, i) => { s.id = 'S' + (i + 1); });
      sB.done(`${total} propositions → ${sols.length} solutions après fusion.`);

      const sC = stepBlock(`Notation des solutions (${problem.id})`);
      await scoreItems(sC, models, sols, 'solution');
      sols.sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));
      biz.solutions[problem.id] = sols;
      biz.done.add(problem.id);
      sC.done('Moyennes calculées.');
      renderResults();
      document.getElementById('sol-' + problem.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      bizStatus(nextProblem() ? 'Solutions trouvées. Tu peux passer au problème suivant.' : 'Tous les problèmes ont été traités.');
    } catch (e) {
      bizStatus(ctrl.signal.aborted ? 'Arrêté.' : e.message, !ctrl.signal.aborted);
    } finally {
      biz.currentProblem = null;
      setBusy(false);
    }
  }

  function problemsSorted() {
    return biz.items.filter((x) => x.type !== 'force').sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));
  }
  function nextProblem() {
    return problemsSorted().find((x) => !biz.done.has(x.id));
  }

  // ---------- Tableaux de résultats ----------
  function scoreBadge(v, kind) {
    const b = el('span', 'score ' + (v == null ? '' : kind === 'probleme' ? (v >= 7 ? 'bad' : v >= 4 ? 'mid' : 'low') : (v >= 7 ? 'good' : v >= 4 ? 'mid' : 'low')), fmt(v));
    return b;
  }
  function notesCell(x) {
    const td = el('td', 'notes');
    for (const m of biz.models) {
      const v = x.notes?.[m];
      const s = el('span', 'n', v == null ? '·' : String(Math.round(v)));
      s.title = short(m) + ' : ' + (v == null ? 'pas de note' : v);
      td.appendChild(s);
    }
    if (x.spread != null && x.spread >= 5) td.appendChild(el('span', 'desaccord', 'désaccord'));
    return td;
  }
  function itemCell(x) {
    const td = el('td', 'item');
    td.append(el('div', 'titre', `${x.id} · ${x.titre}`));
    if (x.detail) td.append(el('div', 'detail', x.detail));
    return td;
  }
  function table(head) {
    const t = el('table', 'biz-table');
    const tr = el('tr');
    head.forEach((h) => tr.appendChild(el('th', null, h)));
    t.appendChild(tr);
    return t;
  }

  function renderResults() {
    const box = $('bizResults');
    box.innerHTML = '';
    const probs = problemsSorted();
    const forces = biz.items.filter((x) => x.type === 'force').sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));
    const next = nextProblem();

    if (next) {
      const bar = el('div', 'biz-next');
      const b = el('button', 'primary', `Chercher des solutions au problème le plus grave : ${next.id}`);
      b.type = 'button';
      b.disabled = busy;
      b.addEventListener('click', () => runSolutions(next.id));
      bar.appendChild(b);
      box.appendChild(bar);
    }

    box.append(el('h3', null, `Problèmes (${probs.length}) — du plus grave au moins grave`));
    const tp = table(['Gravité', 'Type', 'Problème', 'Notes des 6', '']);
    for (const x of probs) {
      const tr = el('tr');
      const tdS = el('td'); tdS.appendChild(scoreBadge(x.avg, 'probleme'));
      tr.append(tdS, el('td', 'type', TYPES[x.type]), itemCell(x), notesCell(x));
      const tdA = el('td');
      if (biz.done.has(x.id)) {
        const a = el('a', 'link', 'Voir les solutions');
        a.href = '#sol-' + x.id;
        tdA.appendChild(a);
      } else {
        const b = el('button', null, 'Solutions');
        b.type = 'button'; b.disabled = busy;
        b.addEventListener('click', () => runSolutions(x.id));
        tdA.appendChild(b);
      }
      tr.appendChild(tdA);
      tp.appendChild(tr);
    }
    box.appendChild(tp);

    for (const x of probs.filter((p) => biz.solutions[p.id])) {
      const sec = el('div', 'biz-sol');
      sec.id = 'sol-' + x.id;
      sec.append(el('h3', null, `Solutions pour ${x.id} : ${x.titre} (gravité ${fmt(x.avg)})`));
      const ts = table(['Note', 'Solution', 'Notes des 6']);
      for (const s of biz.solutions[x.id]) {
        const tr = el('tr');
        const tdS = el('td'); tdS.appendChild(scoreBadge(s.avg, 'solution'));
        tr.append(tdS, itemCell(s), notesCell(s));
        ts.appendChild(tr);
      }
      sec.appendChild(ts);
      box.appendChild(sec);
    }

    box.append(el('h3', null, `Forces (${forces.length}) — de la plus forte à la plus faible`));
    const tf = table(['Note', 'Force', 'Notes des 6']);
    for (const x of forces) {
      const tr = el('tr');
      const tdS = el('td'); tdS.appendChild(scoreBadge(x.avg, 'force'));
      tr.append(tdS, itemCell(x), notesCell(x));
      tf.appendChild(tr);
    }
    box.appendChild(tf);
    box.append(el('p', 'biz-legend', 'Notes des 6 = ' + biz.models.map((m, i) => `${i + 1}. ${short(m)}`).join(' · ') + '. « désaccord » = écart de 5 points ou plus entre les notes.'));
    $('bizExport').disabled = false;
  }

  // ---------- Export du rapport ----------
  function exportReport() {
    if (!biz) return;
    const lines = [`# Analyse d'idée business`, '', `**Idée :** ${biz.idea}`, '', `**Modèles :** ${biz.models.map(short).join(', ')}`, `**Coût :** ${money(biz.cost)}`, ''];
    const row = (x) => `| ${fmt(x.avg)} | ${x.id} · ${x.titre}${x.detail ? ' — ' + x.detail.replace(/\|/g, '/') : ''} | ${biz.models.map((m) => x.notes?.[m] == null ? '·' : Math.round(x.notes[m])).join(' ')} |`;
    lines.push('## Problèmes (gravité /10)', '', '| Gravité | Problème | Notes |', '|---|---|---|', ...problemsSorted().map(row), '');
    for (const x of problemsSorted().filter((p) => biz.solutions[p.id])) {
      lines.push(`### Solutions pour ${x.id} : ${x.titre}`, '', '| Note | Solution | Notes |', '|---|---|---|', ...biz.solutions[x.id].map(row), '');
    }
    lines.push('## Forces (/10)', '', '| Note | Force | Notes |', '|---|---|---|', ...biz.items.filter((x) => x.type === 'force').sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1)).map(row), '');
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'analyse-business.md';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // ---------- Commandes ----------
  function bizStatus(text, err = false) {
    $('bizStatus').textContent = text;
    $('bizStatus').classList.toggle('err', err);
  }
  function setBusy(b) {
    busy = b;
    if (b) ctrl = new AbortController();
    $('bizRun').textContent = b ? 'Arrêter' : 'Analyser l\'idée';
    $('bizRun').classList.toggle('primary', !b);
    document.querySelectorAll('#bizResults button').forEach((x) => { x.disabled = b; });
    if (b) bizStatus('En cours… (chaque étape peut prendre 1 à 3 minutes)');
  }
  $('bizRun').addEventListener('click', () => {
    if (busy) { ctrl.abort(); return; }
    if (biz?.items.length && !confirmNew()) return;
    runAnalysis();
  });
  function confirmNew() {
    // pas de fenêtre bloquante : un second clic dans les 5 s confirme
    if ($('bizRun').dataset.armed) { delete $('bizRun').dataset.armed; return true; }
    $('bizRun').dataset.armed = '1';
    bizStatus('Une analyse est affichée : reclique sur « Analyser l\'idée » pour la remplacer.', true);
    setTimeout(() => { delete $('bizRun').dataset.armed; }, 5000);
    return false;
  }
  $('bizExport').addEventListener('click', exportReport);
  window.addEventListener('beforeunload', (e) => {
    if (biz?.items.length || busy) { e.preventDefault(); e.returnValue = ''; }
  });
  if (MODELS.length) fillModelSelects();
})();
