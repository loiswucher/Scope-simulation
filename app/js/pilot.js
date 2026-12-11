/* Écran Pilote (téléphone du donneur d'ordre) : modifie les paramètres, lance les scénarios.
   Le Pilote est la référence : il renvoie l'état complet à la tablette à sa demande et toutes les 20 s. */
(function () {
  'use strict';
  const h = UI.h;
  const $ = (s) => document.querySelector(s);
  const LOCAL = new URLSearchParams(location.search).get('local') === '1';
  const SCOPE_TIMEOUT = 40000;

  /* ---------- État ---------- */
  const saved = SC.store.get('pilot', null);
  let state = SC.normalizeState(saved && saved.state);
  let dur = saved && SC.isNum(saved.dur) ? SC.clamp(Math.round(saved.dur), 2, 30) : 8;
  let room = SC.store.get('pilotRoom', null);
  if (typeof room !== 'string' || !/^\d{4}$/.test(room)) room = null;
  if (LOCAL && !room) { const r = SC.store.get('room', null); if (typeof r === 'string' && /^\d{4}$/.test(r)) room = r; }
  let link = null;
  let linkStatus = 'connecting';
  let lastScope = 0;
  let linkDetail = '';

  let saveTimer = null;
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(() => SC.store.set('pilot', { state, dur }), 300); }

  /* ---------- Envoi des ordres ---------- */
  const q = { params: {}, rhythm: null, dur: 8, timer: null, first: 0 };
  function flush() {
    clearTimeout(q.timer); q.timer = null; q.first = 0;
    if (!Object.keys(q.params).length && !q.rhythm) return;
    const msg = { t: 'go', params: q.params, rhythm: q.rhythm, dur: q.dur };
    q.params = {}; q.rhythm = null;
    if (link) link.send(msg);
  }
  /* go : nouvelles valeurs cibles (la tablette les rejoint progressivement). opts : { rhythm, dur, now } */
  function go(params, opts) {
    opts = opts || {};
    const clean = SC.sanitizeParams(params);
    const p = state.params;
    Object.assign(p, clean);
    // la systolique reste au-dessus de la diastolique
    if (p.sys !== null && p.dia !== null && p.dia >= p.sys) {
      if ('sys' in clean && !('dia' in clean)) { p.dia = Math.max(SC.PARAMS.dia.min, p.sys - 5); clean.dia = p.dia; }
      else { p.sys = Math.min(SC.PARAMS.sys.max, p.dia + 5); clean.sys = p.sys; }
    }
    Object.assign(q.params, clean);
    if (opts.rhythm && SC.RHYTHMS[opts.rhythm]) { state.rhythm = opts.rhythm; q.rhythm = opts.rhythm; }
    q.dur = opts.dur != null ? opts.dur : dur;
    if (opts.now) flush();
    else {
      if (!q.first) q.first = Date.now();
      clearTimeout(q.timer);
      q.timer = setTimeout(flush, Math.min(250, Math.max(0, 600 - (Date.now() - q.first))));
    }
    updateUI(); saveSoon();
  }
  function patch(p) {
    state = SC.applyPatch(state, p);
    if (link) link.send({ t: 'cfg', patch: p });
    updateUI(); saveSoon();
  }
  function sendState() { if (link) link.send({ t: 'state', state }); }

  /* ---------- Liaison ---------- */
  function onMessage(m) {
    if (m.from !== 'scope') return;
    const wasOff = !lastScope || Date.now() - lastScope >= SCOPE_TIMEOUT;
    lastScope = Date.now();
    if (wasOff) updateConn();
    if (m.t === 'hello') sendState();
    else if (m.t === 'cfg' && m.patch && typeof m.patch === 'object') {
      const p = SC.clone(m.patch); delete p.params; delete p.rhythm;
      state = SC.applyPatch(state, p);
      updateUI(); saveSoon();
    }
  }
  function connect() {
    if (link) { link.close(); link = null; }
    if (!room) return;
    lastScope = 0;
    link = LINK.createLink({
      room, role: 'pilot', local: LOCAL, onMessage,
      onStatus: (s, detail) => { linkStatus = s; linkDetail = detail || ''; if (s === 'open') { sendState(); link.send({ t: 'who' }); } updateConn(); },
    });
  }
  setInterval(() => { if (link && linkStatus === 'open') sendState(); }, 20000);

  function updateConn() {
    const dot = $('#dot'), txt = $('#conn-txt');
    if (!room) { dot.className = 'dot'; txt.textContent = 'Non appairé'; return; }
    let cls = 'dot', t = '';
    const scopeOn = lastScope && Date.now() - lastScope < SCOPE_TIMEOUT;
    if (linkStatus === 'open') { cls += scopeOn ? ' ok' : ' wait'; t = scopeOn ? 'Tablette connectée' : 'En attente de la tablette'; }
    else if (linkStatus === 'connecting') { cls += ' wait'; t = linkDetail ? linkDetail.split(/[:(]/)[0].trim() : 'Connexion…'; }
    else { cls += ' err'; t = linkStatus === 'error' ? 'Liaison indisponible' : 'Liaison perdue'; }
    dot.className = cls;
    txt.textContent = t + ' · ' + room;
    txt.title = linkDetail;
  }
  setInterval(updateConn, 1500);

  /* ---------- Saisie des valeurs ---------- */
  function stepParam(k, dir) {
    const def = SC.PARAMS[k];
    let v = state.params[k];
    if (v === null) v = SC.PROFILES[state.patient.profile].normal[k];
    else v = SC.round(k, v + dir * def.step);
    go({ [k]: SC.clamp(v, def.min, def.max) });
  }
  function bindRepeat(btn, fn) {
    let t1 = null, t2 = null;
    const stop = () => { clearTimeout(t1); clearInterval(t2); t1 = t2 = null; };
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); fn(); stop(); t1 = setTimeout(() => { t2 = setInterval(fn, 110); }, 450); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stop));
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  function editValue(k) {
    const def = SC.PARAMS[k];
    UI.numberDialog({
      title: def.name, label: 'Valeur cible (' + def.unit + ')', value: state.params[k], min: def.min, max: def.max, dec: def.dec, unit: def.unit, allowNull: true,
    }, (v) => go({ [k]: v === null ? null : SC.round(k, v) }));
  }
  const refs = { val: {}, card: {}, mean: null, chips: {}, patient: null, rtitle: null };
  function control(k) {
    const def = SC.PARAMS[k];
    const val = h('button', { class: 'val', type: 'button', 'aria-label': def.name + ' : saisir une valeur', onclick: () => editValue(k) });
    const minus = h('button', { type: 'button', 'aria-label': 'Diminuer ' + def.label, text: '−' });
    const plus = h('button', { type: 'button', 'aria-label': 'Augmenter ' + def.label, text: '+' });
    bindRepeat(minus, () => stepParam(k, -1));
    bindRepeat(plus, () => stepParam(k, 1));
    refs.val[k] = val;
    return [val, h('div', { class: 'stepper' }, minus, plus)];
  }
  function cardHead(tile, unit) {
    const eye = h('button', { class: 'icon-btn eye', type: 'button', 'aria-label': 'Afficher ou masquer ' + SC.TILE_LABEL[tile] + ' sur la tablette', text: '👁', onclick: () => patch({ enabled: { [tile]: !state.enabled[tile] } }) });
    return h('div', { class: 'pcard-head' }, h('span', null, SC.TILE_LABEL[tile], ' ', h('span', { class: 'u', text: unit })), eye);
  }

  /* ---------- Rendu principal ---------- */
  const root = $('#root');
  function renderMain() {
    $('#nav').hidden = false;
    refs.val = {}; refs.card = {};
    const patientBtn = h('button', { class: 'patient-btn', type: 'button', onclick: openPatient });
    refs.patient = patientBtn;

    const rhythms = h('div', { class: 'rhythms', role: 'group', 'aria-label': 'Rythme cardiaque' });
    refs.chips = {};
    Object.keys(SC.RHYTHMS).forEach((r) => {
      const c = h('button', { class: 'chip' + (r === 'tv' || r === 'fv' || r === 'asystolie' ? ' alert' : ''), type: 'button', text: SC.RHYTHM_SHORT[r], onclick: () => setRhythm(r) });
      refs.chips[r] = c; rhythms.append(c);
    });

    const out = h('output', { text: dur + ' s' });
    const range = h('input', {
      type: 'range', min: '2', max: '30', step: '1', value: String(dur), 'aria-label': 'Durée de la transition en secondes',
      oninput: () => { dur = Number(range.value); out.textContent = dur + ' s'; saveSoon(); },
    });
    const trans = h('div', { class: 'trans' }, h('span', { text: 'Transition' }), range, out);

    const cards = h('div', { class: 'cards' });
    const simple = (tile, k) => {
      const [val, stepper] = control(k);
      const c = h('section', { class: 'pcard' }, cardHead(tile, SC.PARAMS[k].unit), val, stepper);
      refs.card[tile] = c; return c;
    };
    cards.append(simple('hr', 'hr'), simple('spo2', 'spo2'));
    const [vs, ss] = control('sys'), [vd, sd] = control('dia');
    refs.mean = h('div', { class: 'pa-mean' });
    const pa = h('section', { class: 'pcard wide' }, cardHead('pa', 'mmHg'),
      h('div', { class: 'pa-cols' },
        h('div', null, h('div', { class: 'sub', text: 'SYSTOLIQUE' }), vs, ss),
        h('div', null, h('div', { class: 'sub', text: 'DIASTOLIQUE' }), vd, sd)),
      refs.mean);
    refs.card.pa = pa;
    cards.append(pa, simple('rr', 'rr'), simple('temp', 'temp'), simple('glu', 'glu'));

    root.replaceChildren(h('main', { class: 'pilot-main' }, patientBtn, rhythms, trans, cards));
    updateUI();
  }

  function updateUI() {
    if (!refs.patient) return;
    const p = state.patient;
    refs.patient.replaceChildren(
      h('span', null, h('b', { text: p.name || 'Patient sans nom' }), h('small', { text: [p.bed, SC.PROFILES[p.profile].label].filter(Boolean).join(' · ') })),
      h('span', { class: 'tag', text: 'Modifier' }));
    Object.keys(refs.chips).forEach((r) => refs.chips[r].classList.toggle('on', state.rhythm === r));
    SC.PARAM_KEYS.forEach((k) => {
      const el = refs.val[k]; if (!el) return;
      const v = state.params[k];
      el.textContent = SC.fmtParam(k, v);
      el.classList.toggle('null', v === null);
    });
    const m = SC.meanPA(state.params.sys, state.params.dia);
    if (refs.mean) refs.mean.textContent = m === null ? 'PA moyenne : ---' : 'PA moyenne : ' + m + ' mmHg';
    const al = SC.evalAlarms(state.params, state.rhythm, state);
    SC.TILES.forEach((t) => {
      const c = refs.card[t]; if (!c) return;
      c.classList.toggle('off', !state.enabled[t]);
      const a = al.filter((x) => x.tile === t);
      c.classList.toggle('al-high', a.some((x) => x.prio === 'high'));
      c.classList.toggle('al-med', a.length > 0 && !a.some((x) => x.prio === 'high'));
    });
  }

  /* ---------- Rythme ---------- */
  const VITAL = ['hr', 'spo2', 'sys', 'dia', 'rr'];
  function setRhythm(r) {
    const arrest = r === 'fv' || r === 'asystolie';
    const wasArrest = state.rhythm === 'fv' || state.rhythm === 'asystolie';
    const params = {};
    if (arrest && !wasArrest) VITAL.forEach((k) => { params[k] = null; });
    if (!arrest) {
      const normal = SC.PROFILES[state.patient.profile].normal;
      VITAL.forEach((k) => { if (state.params[k] === null) params[k] = normal[k]; });
      if (r === 'tv' && (state.params.hr === null || state.params.hr < 140)) params.hr = 180;
    }
    go(params, { rhythm: r, dur: 2, now: true });
  }

  /* ---------- Patient ---------- */
  function setProfile(id) {
    patch(SC.profilePatch(id));
    go(SC.PROFILES[id].normal, { rhythm: 'sinus', dur: dur, now: true });
    UI.toast('Valeurs et seuils : ' + SC.PROFILES[id].label);
  }
  function openPatient() {
    const s = UI.sheet('Patient');
    let t = null;
    const name = h('input', { class: 'field', type: 'text', maxLength: 40, placeholder: 'Ex. M. Dupont', value: state.patient.name, 'aria-label': 'Nom du patient' });
    const bed = h('input', { class: 'field', type: 'text', maxLength: 20, placeholder: 'Ex. Chambre 12', value: state.patient.bed, 'aria-label': 'Chambre ou lit' });
    const send = () => patch({ patient: { name: name.value.trim(), bed: bed.value.trim() } });
    [name, bed].forEach((i) => i.addEventListener('input', () => { clearTimeout(t); t = setTimeout(send, 350); }));
    const chips = h('div', { class: 'rhythms' });
    const draw = () => {
      chips.replaceChildren(...Object.keys(SC.PROFILES).map((id) => h('button', {
        class: 'chip' + (state.patient.profile === id ? ' on' : ''), type: 'button', text: SC.PROFILES[id].label,
        onclick: () => { setProfile(id); draw(); },
      })));
    };
    draw();
    s.body.append(
      h('label', { class: 'lbl', text: 'Nom affiché sur la tablette' }), name,
      h('label', { class: 'lbl', text: 'Chambre / lit' }), bed,
      h('label', { class: 'lbl', text: 'Profil' }), chips,
      h('p', { class: 'muted', text: 'Choisir un profil applique ses valeurs normales et ses seuils d’alarme (valeurs indicatives de formation).' }),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', text: 'Fermer', onclick: s.close })));
  }

  /* ---------- Scénarios ---------- */
  let run = null;
  let progTimer = null;
  function stopScenario(quiet) {
    if (!run) return;
    clearTimeout(run.timer); clearInterval(progTimer); progTimer = null;
    run = null;
    document.body.classList.remove('playing');
    $('#player').hidden = true;
    if (!quiet) UI.toast('Scénario arrêté');
  }
  function startScenario(sc) {
    stopScenario(true);
    const prof = sc.profile === 'any' ? state.patient.profile : sc.profile;
    if (prof !== state.patient.profile) patch(SC.profilePatch(prof));
    run = { sc, i: 0, base: SCN.baseFor(sc, prof), paused: false, timer: null, t0: 0, durMs: 0, waitMs: 0 };
    document.body.classList.add('playing');
    $('#player').hidden = false;
    progTimer = setInterval(renderPlayer, 250);
    goStep(0);
  }
  function goStep(i) {
    if (!run) return;
    clearTimeout(run.timer);
    const n = run.sc.steps.length;
    i = SC.clamp(i, 0, n - 1);
    run.i = i;
    const step = run.sc.steps[i];
    const f = SC.foldScenario(run.sc, i, run.base, 'sinus');
    go(f.params, { rhythm: f.rhythm, dur: step.dur, now: true });
    run.t0 = Date.now(); run.durMs = step.dur * 1000; run.waitMs = step.wait * 1000;
    scheduleAuto();
    renderPlayer();
  }
  function scheduleAuto() {
    clearTimeout(run.timer);
    const step = run.sc.steps[run.i];
    if (run.paused || step.wait <= 0 || run.i >= run.sc.steps.length - 1) return;
    const left = Math.max(0, run.t0 + run.durMs + run.waitMs - Date.now());
    const i = run.i;
    run.timer = setTimeout(() => { if (run && run.i === i) goStep(i + 1); }, left);
  }
  function renderPlayer() {
    const el = $('#player');
    if (!run) { el.hidden = true; return; }
    const sc = run.sc, n = sc.steps.length, step = sc.steps[run.i];
    const last = run.i >= n - 1;
    const elapsed = Date.now() - run.t0;
    const pct = run.durMs > 0 ? SC.clamp(elapsed / run.durMs, 0, 1) * 100 : 100;
    let info = '';
    if (step.wait > 0 && !last && !run.paused) info = ' · suite auto dans ' + Math.max(0, Math.ceil((run.durMs + run.waitMs - elapsed) / 1000)) + ' s';
    else if (run.paused && step.wait > 0) info = ' · auto en pause';
    if (el._built !== sc.id) {
      el._built = sc.id;
      el.replaceChildren(h('div', { class: 'player-inner' },
        h('div', { class: 'p-title' }, h('span', { id: 'p-name' }), h('button', { class: 'icon-btn', type: 'button', style: 'color:#fff;width:34px;height:34px;margin:-6px -6px 0 0', 'aria-label': 'Arrêter le scénario', text: '✕', onclick: () => stopScenario() })),
        h('div', { class: 'p-step', id: 'p-step' }),
        h('div', { class: 'bar' }, h('i', { id: 'p-bar' })),
        h('div', { class: 'p-btns' },
          h('button', { type: 'button', id: 'p-prev', text: '◀ Préc.', onclick: () => goStep(run.i - 1) }),
          h('button', { type: 'button', id: 'p-pause', text: '⏸', 'aria-label': 'Pause du passage automatique', onclick: () => { run.paused = !run.paused; scheduleAuto(); renderPlayer(); } }),
          h('button', { type: 'button', class: 'next', id: 'p-next', onclick: () => { if (run.i >= run.sc.steps.length - 1) { stopScenario(true); UI.toast('Scénario terminé'); } else goStep(run.i + 1); } }))));
    }
    $('#p-name').textContent = sc.name;
    $('#p-step').textContent = 'Étape ' + (run.i + 1) + '/' + n + ' · ' + step.label + info;
    $('#p-bar').style.width = pct + '%';
    $('#p-prev').disabled = run.i === 0;
    $('#p-pause').textContent = run.paused ? '▶' : '⏸';
    $('#p-pause').style.display = sc.steps.some((s) => s.wait > 0) ? '' : 'none';
    $('#p-next').textContent = last ? 'Terminer ✔' : 'Suivant ▶';
  }
  function openScenarios() {
    const s = UI.sheet('Scénarios', { wide: true });
    const list = SCN.all();
    const body = s.body;
    body.append(h('p', { class: 'muted', text: 'Touchez un scénario pour le lancer. Vous passez d’une étape à l’autre quand vous voulez ; les valeurs rejoignent leur cible progressivement.' }));
    const sec = (title, items) => {
      if (!items.length) return;
      body.append(h('h3', { class: 'sec-title', text: title }));
      items.forEach((sc) => {
        const prof = sc.profile === 'any' ? 'Tout profil' : SC.PROFILES[sc.profile].label;
        body.append(h('button', { class: 'list-item', type: 'button', onclick: () => { s.close(); startScenario(sc); } },
          h('b', { text: sc.name }),
          h('p', { text: sc.description || '' }),
          h('div', { class: 'meta' }, h('span', { class: 'tag', text: prof }), h('span', { class: 'tag olive', text: sc.steps.length + (sc.steps.length > 1 ? ' étapes' : ' étape') }))));
      });
    };
    sec('Mes scénarios', list.filter((x) => !x.builtin));
    sec('Scénarios fournis', list.filter((x) => x.builtin));
    body.append(h('div', { class: 'btn-row' },
      h('a', { class: 'btn ghost', href: 'editor.html' + (LOCAL ? '?local=1' : ''), text: 'Créer ou modifier des scénarios' })));
  }

  /* ---------- Fenêtres : affichage, alarmes, menu ---------- */
  function openDisplay() {
    const s = UI.sheet('Affichage sur la tablette');
    s.body.append(UI.displayEditor(() => state, patch), h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', text: 'Fermer', onclick: s.close })));
  }
  function openAlarms() {
    const s = UI.sheet('Alarmes', { wide: true });
    s.body.append(h('p', { class: 'muted', text: 'Seuils communs : ils se règlent aussi depuis la tablette, et les deux écrans restent synchronisés.' }),
      UI.limitsEditor(() => state, patch), h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', text: 'Fermer', onclick: s.close })));
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function toLocalInput(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function openClock() {
    const s = UI.sheet('Heure et date affichées');
    const base = new Date(Date.now() + (state.clockOffset || 0));
    const inp = h('input', { class: 'field', type: 'datetime-local', value: toLocalInput(base), 'aria-label': 'Date et heure simulées' });
    s.body.append(
      h('p', { class: 'muted', text: 'Par défaut, la tablette affiche l’heure réelle. Vous pouvez simuler une autre heure, qui continue ensuite de s’écouler normalement.' }),
      inp,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', type: 'button', text: 'Heure réelle', onclick: () => { patch({ clockOffset: null }); s.close(); UI.toast('Heure réelle'); } }),
        h('button', { class: 'btn', type: 'button', text: 'Appliquer', onclick: () => {
          const t = new Date(inp.value).getTime();
          if (!isFinite(t)) { UI.toast('Date invalide'); return; }
          patch({ clockOffset: t - Date.now() }); s.close(); UI.toast('Heure simulée appliquée');
        } })));
  }
  function openHelp() {
    const s = UI.sheet('Aide');
    const li = (t) => h('li', { text: t });
    s.body.append(
      h('ol', { style: 'padding-left:20px' },
        li('Sur la tablette, ouvrez la page « Scope » et touchez l’écran : un code à 4 chiffres s’affiche.'),
        li('Sur ce téléphone, saisissez le même code.'),
        li('Les boutons − et + changent une valeur (maintenez pour répéter) ; touchez le chiffre pour saisir une valeur exacte ou « --- ».'),
        li('La barre « Transition » règle le temps que mettent les valeurs à rejoindre leur cible.'),
        li('Le bouton ▶ Scénarios lance un déroulé en plusieurs étapes.')),
      h('p', { class: 'muted', text: 'Les courbes sont générées sur la tablette : seuls les ordres circulent, aucune donnée de patient réel n’est transmise.' }),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', text: 'Fermer', onclick: s.close })));
  }
  function openMenu() {
    const s = UI.sheet('Menu');
    const b = s.body;
    const item = (ic, title, sub, fn) => h('button', { class: 'menu-btn', type: 'button', onclick: fn },
      h('span', { class: 'ic', text: ic }), h('span', null, title, sub ? h('small', { text: sub }) : null));
    const codeIn = h('input', { class: 'field code-input', type: 'text', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 4, placeholder: room || '0000', autocomplete: 'off', 'aria-label': 'Code à 4 chiffres de la tablette', style: 'font-size:30px;padding:8px 8px 8px 16px' });
    const codeErr = h('div', { class: 'err' });
    const applyCode = () => {
      const c = codeIn.value.trim();
      if (!/^\d{4}$/.test(c)) { codeErr.textContent = 'Le code comporte 4 chiffres.'; return; }
      if (c === room) { codeErr.textContent = 'Déjà connecté à cette tablette.'; return; }
      room = c; SC.store.set('pilotRoom', room);
      connect(); updateConn(); s.close();
      UI.toast('Connexion à la tablette ' + c + '…');
    };
    codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.replace(/\D/g, '').slice(0, 4); codeErr.textContent = ''; if (codeIn.value.length === 4) applyCode(); });
    codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyCode(); });
    b.append(
      h('h3', { class: 'sec-title', text: 'Tablette (code)' }),
      h('p', { class: 'muted', style: 'margin:0 0 8px', text: 'Connecté au code ' + (room || '—') + '. Pour piloter une autre tablette, saisissez son code :' }),
      codeIn, codeErr,
      h('h3', { class: 'sec-title', text: 'Habillage du scope' }),
      UI.skinPicker(() => state, patch),
      h('h3', { class: 'sec-title', text: 'Réglages' }),
      UI.toggleRow('Variations naturelles', state.jitter, (v) => patch({ jitter: v }), 'La FC, la FR et la SpO₂ bougent légèrement, comme sur un vrai scope.'),
      item('🕒', 'Heure et date affichées', state.clockOffset === null ? 'Heure réelle' : 'Heure simulée', () => { s.close(); openClock(); }),
      item('✎', 'Éditeur de scénarios', 'Créer, modifier, importer, exporter', () => { location.href = 'editor.html' + (LOCAL ? '?local=1' : ''); }),
      item('?', 'Aide', null, () => { s.close(); openHelp(); }),
      item('⌂', 'Page d’accueil', null, () => { location.href = 'index.html'; }));
  }
  $('#nav-scn').addEventListener('click', openScenarios);
  $('#nav-disp').addEventListener('click', openDisplay);
  $('#nav-alm').addEventListener('click', openAlarms);
  $('#nav-menu').addEventListener('click', openMenu);

  /* ---------- Appairage ---------- */
  function renderPair() {
    $('#nav').hidden = true;
    refs.patient = null;
    stopScenario(true);
    const input = h('input', { class: 'field code-input', type: 'text', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 4, placeholder: '0000', autocomplete: 'off', 'aria-label': 'Code à 4 chiffres affiché sur la tablette' });
    const err = h('div', { class: 'err' });
    const submit = () => {
      const c = input.value.trim();
      if (!/^\d{4}$/.test(c)) { err.textContent = 'Le code comporte 4 chiffres.'; return; }
      room = c; SC.store.set('pilotRoom', room);
      connect(); renderMain(); updateConn();
    };
    input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 4); err.textContent = ''; if (input.value.length === 4) submit(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    root.replaceChildren(h('div', { class: 'pair' },
      h('h1', { text: 'Pilote du scope' }),
      h('p', { text: 'Saisissez le code à 4 chiffres affiché sur la tablette.' }),
      input, err,
      h('button', { class: 'btn', type: 'button', text: 'Se connecter', onclick: submit }),
      h('p', { style: 'margin-top:26px' }, h('a', { href: 'index.html', text: 'Retour à l’accueil', style: 'color:var(--teal-d);font-weight:700' }))));
    setTimeout(() => input.focus(), 100);
    updateConn();
  }
  function unpair() {
    if (link) { link.close(); link = null; }
    room = null; SC.store.del('pilotRoom');
    renderPair();
  }

  /* ---------- Lancement ---------- */
  if (LOCAL) $('#trial').hidden = false;
  if (room) { connect(); renderMain(); } else renderPair();
  updateConn();
  window.addEventListener('pagehide', () => { clearTimeout(saveTimer); SC.store.set('pilot', { state, dur }); flush(); });
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__pilot = { get state() { return state; }, go, patch, get run() { return run; } };
})();
