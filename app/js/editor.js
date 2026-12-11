/* Éditeur de scénarios : créer, modifier, dupliquer, importer et exporter.
   Les scénarios créés sont conservés sur cet appareil (celui du donneur d'ordre). */
(function () {
  'use strict';
  const h = UI.h;
  const root = document.getElementById('root');
  const LOCAL = new URLSearchParams(location.search).get('local') === '1';
  document.getElementById('back').href = 'pilot.html' + (LOCAL ? '?local=1' : '');

  const PROFILE_LABEL = { adulte: 'Adulte', enfant: 'Enfant', nourrisson: 'Nourrisson', any: 'Tout profil (suit le patient)' };

  function ask(title, text, okLabel, fn) {
    const s = UI.sheet(title);
    s.body.append(h('p', { text }), h('div', { class: 'btn-row' },
      h('button', { class: 'btn ghost', type: 'button', text: 'Annuler', onclick: s.close }),
      h('button', { class: 'btn danger', type: 'button', text: okLabel, onclick: () => { s.close(); fn(); } })));
  }

  /* ---------- Liste ---------- */
  function renderList() {
    const all = SCN.all();
    const mine = all.filter((s) => !s.builtin), fixed = all.filter((s) => s.builtin);
    const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => importFile(fileInput) });
    const item = (sc) => {
      const prof = PROFILE_LABEL[sc.profile] || '';
      return h('div', { class: 'step-card' },
        h('b', { style: 'font-size:18px', text: sc.name }),
        h('p', { class: 'muted', style: 'margin:4px 0 8px', text: sc.description || '' }),
        h('div', { class: 'meta', style: 'display:flex;gap:6px;flex-wrap:wrap' }, h('span', { class: 'tag', text: prof }), h('span', { class: 'tag olive', text: sc.steps.length + ' étape' + (sc.steps.length > 1 ? 's' : '') })),
        h('div', { class: 'step-actions' },
          sc.builtin ? null : h('button', { class: 'btn small', type: 'button', text: 'Modifier', onclick: () => renderEdit(SC.clone(sc)) }),
          h('button', { class: 'btn ghost small', type: 'button', text: sc.builtin ? 'Dupliquer pour modifier' : 'Dupliquer', onclick: () => {
            const c = SC.clone(sc); delete c.builtin; c.id = SCN.newId(); c.name = (sc.name + ' (copie)').slice(0, 60); renderEdit(c, true);
          } }),
          sc.builtin ? null : h('button', { class: 'btn danger small', type: 'button', text: 'Supprimer', onclick: () => ask('Supprimer ce scénario ?', '« ' + sc.name + ' » sera supprimé de cet appareil.', 'Supprimer', () => {
            SCN.saveUser(SCN.loadUser().filter((x) => x.id !== sc.id)); renderList(); UI.toast('Scénario supprimé');
          }) })));
    };
    root.replaceChildren(...[
      h('h1', { text: 'Éditeur de scénarios' }),
      h('p', { class: 'muted', text: 'Un scénario est une suite d’étapes. À chaque étape, vous indiquez les valeurs à atteindre et le temps de transition.' }),
      h('div', { class: 'ed-bar' },
        h('button', { class: 'btn', type: 'button', text: '+ Nouveau scénario', onclick: () => renderEdit({ id: SCN.newId(), name: '', description: '', profile: 'adulte', steps: [{ label: 'État initial', dur: 3, wait: 0, rhythm: null, set: {} }] }, true) }),
        h('button', { class: 'btn ghost', type: 'button', text: 'Importer', onclick: () => fileInput.click() }),
        h('button', { class: 'btn ghost', type: 'button', text: 'Exporter les miens', onclick: exportMine }),
        fileInput),
      h('h3', { class: 'sec-title', text: 'Mes scénarios' }),
      mine.length ? mine.map(item) : h('p', { class: 'muted', text: 'Aucun pour l’instant. Créez-en un, ou dupliquez un scénario fourni pour le modifier.' }),
      h('h3', { class: 'sec-title', text: 'Scénarios fournis' }),
      fixed.map(item)].flat());
    window.scrollTo(0, 0);
  }

  function exportMine() {
    const mine = SCN.loadUser();
    if (!mine.length) { UI.toast('Aucun scénario à exporter'); return; }
    const blob = new Blob([JSON.stringify({ app: 'scope-simulateur', version: 1, scenarios: mine }, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'scenarios-scope.json' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function importFile(input) {
    const f = input.files && input.files[0];
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) { UI.toast('Fichier trop volumineux'); return; }
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(String(r.result));
        const arr = Array.isArray(data) ? data : (data && Array.isArray(data.scenarios) ? data.scenarios : []);
        const clean = arr.slice(0, 100).map(SCN.sanitize).filter(Boolean);
        if (!clean.length) { UI.toast('Aucun scénario valide dans ce fichier'); return; }
        const cur = SCN.loadUser();
        const ids = new Set(cur.map((x) => x.id).concat(SCN.BUILTIN.map((x) => x.id)));
        clean.forEach((sc) => { if (ids.has(sc.id)) sc.id = SCN.newId(); ids.add(sc.id); });
        SCN.saveUser(cur.concat(clean));
        renderList(); UI.toast(clean.length + ' scénario' + (clean.length > 1 ? 's' : '') + ' importé' + (clean.length > 1 ? 's' : ''));
      } catch (e) { UI.toast('Fichier illisible'); }
    };
    r.readAsText(f);
    input.value = '';
  }

  /* ---------- Édition ---------- */
  function renderEdit(sc, isNew) {
    const cur = SCN.sanitize(sc);
    cur.id = sc.id || cur.id;
    const previews = [];

    function foldBefore(i) {
      const base = SCN.baseFor(cur, 'adulte');
      return i === 0 ? { params: base, rhythm: 'sinus' } : SC.foldScenario(cur, i - 1, base, 'sinus');
    }
    function previewText(i) {
      const base = SCN.baseFor(cur, 'adulte');
      const f = SC.foldScenario(cur, i, base, 'sinus');
      const p = f.params, F = SC.fmtParam;
      const pa = p.sys === null && p.dia === null ? '---' : F('sys', p.sys) + '/' + F('dia', p.dia);
      return 'Après cette étape : FC ' + F('hr', p.hr) + ' · SpO₂ ' + F('spo2', p.spo2) + ' · PA ' + pa + ' · FR ' + F('rr', p.rr)
        + ' · T° ' + F('temp', p.temp) + ' · Glycémie ' + F('glu', p.glu) + ' g/L · ' + SC.RHYTHMS[f.rhythm];
    }
    function updatePreviews() { previews.forEach((el, i) => { el.textContent = previewText(i); }); }

    const name = h('input', { class: 'field', type: 'text', maxLength: 60, placeholder: 'Ex. Hypoglycémie chez le diabétique', value: cur.name, 'aria-label': 'Nom du scénario', oninput: () => { cur.name = name.value; } });
    const desc = h('textarea', { class: 'field', maxLength: 400, placeholder: 'Ce que vous voulez rappeler à vous-même (jamais affiché sur la tablette)', 'aria-label': 'Description', oninput: () => { cur.description = desc.value; } });
    desc.value = cur.description;
    const prof = h('select', { class: 'field', 'aria-label': 'Profil du patient', onchange: () => { cur.profile = prof.value; updatePreviews(); } },
      SCN.PROFILE_IDS.map((id) => h('option', { value: id, text: PROFILE_LABEL[id], selected: cur.profile === id })));

    const stepsBox = h('div');

    function stepCard(step, i) {
      const n = cur.steps.length;
      const label = h('input', { class: 'field', type: 'text', maxLength: 60, value: step.label, 'aria-label': 'Nom de l’étape ' + (i + 1), oninput: () => { step.label = label.value; } });
      const move = (d) => { const j = i + d; if (j < 0 || j >= n) return; const t = cur.steps[i]; cur.steps[i] = cur.steps[j]; cur.steps[j] = t; draw(); };
      const num = (key, lo, hi, lblTxt, hint) => {
        const inp = h('input', { class: 'field', type: 'number', inputMode: 'decimal', step: 'any', min: String(lo), max: String(hi), value: String(step[key]), 'aria-label': lblTxt });
        inp.addEventListener('input', () => { const v = inp.valueAsNumber; if (isFinite(v)) step[key] = SC.clamp(v, lo, hi); });
        inp.addEventListener('change', () => { if (!isFinite(inp.valueAsNumber)) inp.value = String(step[key]); });
        return h('label', null, lblTxt, inp, hint ? h('small', { class: 'muted', style: 'display:block;font-weight:500', text: hint }) : null);
      };
      const rh = h('select', { class: 'field', 'aria-label': 'Rythme', onchange: () => { step.rhythm = rh.value || null; updatePreviews(); } },
        h('option', { value: '', text: 'Inchangé', selected: !step.rhythm }),
        Object.keys(SC.RHYTHMS).map((r) => h('option', { value: r, text: SC.RHYTHMS[r], selected: step.rhythm === r })));

      const pg = h('div', { class: 'pgrid' });
      SC.PARAM_KEYS.forEach((k) => {
        const def = SC.PARAMS[k];
        const has = Object.prototype.hasOwnProperty.call(step.set, k);
        const isNull = has && step.set[k] === null;
        const cb = h('input', { type: 'checkbox', checked: has, 'aria-label': 'Modifier ' + def.label + ' à cette étape', onchange: () => {
          if (cb.checked) { const prev = foldBefore(i).params[k]; step.set[k] = prev === undefined ? SCN.baseFor(cur, 'adulte')[k] : prev; } else delete step.set[k];
          draw();
        } });
        const val = h('input', { class: 'field', type: 'number', inputMode: 'decimal', step: 'any', min: String(def.min), max: String(def.max), disabled: !has || isNull, 'aria-label': def.name,
          value: has && !isNull ? String(step.set[k]) : '' });
        val.addEventListener('input', () => { const v = val.valueAsNumber; if (isFinite(v)) { step.set[k] = SC.clamp(v, def.min, def.max); updatePreviews(); } });
        val.addEventListener('change', () => { if (!isFinite(val.valueAsNumber)) val.value = String(step.set[k]); else val.value = String(step.set[k]); });
        const nul = h('input', { type: 'checkbox', checked: isNull, disabled: !has, 'aria-label': def.label + ' : aucune valeur', onchange: () => {
          if (nul.checked) step.set[k] = null; else { const prev = foldBefore(i).params[k]; step.set[k] = prev === null || prev === undefined ? SCN.baseFor(cur, 'adulte')[k] : prev; }
          draw();
        } });
        pg.append(h('div', { class: 'pitem' + (has ? ' on' : '') },
          h('label', { class: 'ph' }, cb, def.label + ' (' + def.unit + ')'),
          h('div', { class: 'pv' }, val, h('label', null, nul, '---'))));
      });

      const prev = h('div', { class: 'preview' });
      previews[i] = prev;

      return h('section', { class: 'step-card' },
        h('header', null, h('span', { class: 'n', text: String(i + 1) }), label),
        h('div', { class: 'step-grid' },
          num('dur', 0, 120, 'Transition (secondes)', 'Temps pour atteindre les valeurs'),
          num('wait', 0, 3600, 'Attente avant la suite (s)', '0 = je passe à la suite moi-même'),
          h('label', null, 'Rythme', rh)),
        h('div', { class: 'lbl', style: 'margin-top:6px', text: 'Valeurs à modifier à cette étape (les autres restent comme avant)' }),
        pg, prev,
        h('div', { class: 'step-actions' },
          h('button', { class: 'btn ghost small', type: 'button', text: '↑', 'aria-label': 'Monter', disabled: i === 0, onclick: () => move(-1) }),
          h('button', { class: 'btn ghost small', type: 'button', text: '↓', 'aria-label': 'Descendre', disabled: i === n - 1, onclick: () => move(1) }),
          h('button', { class: 'btn ghost small', type: 'button', text: 'Reprendre l’état actuel du pilote', onclick: () => {
            const p = SC.store.get('pilot', null);
            if (!p || !p.state) { UI.toast('Aucun état du pilote trouvé sur cet appareil'); return; }
            const st = SC.normalizeState(p.state);
            step.set = SC.clone(st.params); step.rhythm = st.rhythm === 'sinus' ? null : st.rhythm;
            draw(); UI.toast('Valeurs actuelles du pilote reprises');
          } }),
          h('button', { class: 'btn ghost small', type: 'button', text: 'Dupliquer', onclick: () => { cur.steps.splice(i + 1, 0, SC.clone(step)); draw(); } }),
          h('button', { class: 'btn danger small', type: 'button', text: 'Supprimer', disabled: n <= 1, onclick: () => { cur.steps.splice(i, 1); draw(); } })));
    }

    function draw() {
      previews.length = 0;
      stepsBox.replaceChildren(...cur.steps.map(stepCard));
      updatePreviews();
    }
    draw();

    function save() {
      const clean = SCN.sanitize(Object.assign({}, cur, { name: cur.name.trim() }));
      if (!cur.name.trim()) { UI.toast('Donnez un nom au scénario'); name.focus(); return; }
      clean.id = cur.id;
      const list = SCN.loadUser();
      const idx = list.findIndex((x) => x.id === clean.id);
      if (idx >= 0) list[idx] = clean; else list.push(clean);
      SCN.saveUser(list);
      UI.toast('Scénario enregistré');
      renderList();
    }

    root.replaceChildren(
      h('h1', { text: isNew ? 'Nouveau scénario' : 'Modifier le scénario' }),
      h('label', { class: 'lbl', text: 'Nom' }), name,
      h('label', { class: 'lbl', text: 'Profil du patient' }), prof,
      h('label', { class: 'lbl', text: 'Description (pour vous)' }), desc,
      h('h3', { class: 'sec-title', text: 'Étapes' }),
      stepsBox,
      h('div', { class: 'ed-bar' },
        h('button', { class: 'btn olive', type: 'button', text: '+ Ajouter une étape', onclick: () => { cur.steps.push({ label: 'Étape ' + (cur.steps.length + 1), dur: 10, wait: 0, rhythm: null, set: {} }); draw(); } })),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', type: 'button', text: 'Annuler', onclick: renderList }),
        h('button', { class: 'btn', type: 'button', text: 'Enregistrer', onclick: save })));
    window.scrollTo(0, 0);
  }

  renderList();
})();
