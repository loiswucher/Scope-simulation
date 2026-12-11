/* Petits composants d'interface partagés (pilote, scope, éditeur). Aucun innerHTML : tout passe par textContent. */
(function (root) {
  'use strict';
  const SC = root.SC;

  function h(tag, attrs) {
    const e = root.document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style' && typeof v === 'string') e.style.cssText = v;
        else if (k === 'dataset') Object.assign(e.dataset, v);
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else if (k in e && k !== 'list') e[k] = v;
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    for (let i = 2; i < arguments.length; i++) {
      const kids = Array.isArray(arguments[i]) ? arguments[i] : [arguments[i]];
      for (const kid of kids) {
        if (kid === null || kid === undefined || kid === false) continue;
        e.append(kid.nodeType ? kid : root.document.createTextNode(String(kid)));
      }
    }
    return e;
  }

  /* ---------- Fenêtre (feuille du bas sur téléphone, panneau sur tablette) ---------- */
  let openSheets = [];
  function sheet(title, opts) {
    opts = opts || {};
    const body = h('div', { class: 'sheet-body' });
    const close = () => {
      if (!bg.isConnected) return;
      bg.remove();
      openSheets = openSheets.filter((s) => s !== api);
      if (opts.onClose) opts.onClose();
    };
    const panel = h('div', { class: 'sheet' + (opts.wide ? ' wide' : ''), role: 'dialog', 'aria-label': title },
      h('div', { class: 'sheet-head' },
        h('h2', { text: title }),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', text: '✕', onclick: close })),
      body);
    const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) close(); } }, panel);
    root.document.body.append(bg);
    const api = { el: bg, body, close };
    openSheets.push(api);
    return api;
  }
  root.document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openSheets.length) openSheets[openSheets.length - 1].close();
  });

  function toast(msg, ms) {
    root.document.querySelectorAll('.toast').forEach((t) => t.remove());
    const t = h('div', { class: 'toast', role: 'status', text: msg });
    root.document.body.append(t);
    setTimeout(() => t.remove(), ms || 3500);
  }

  /* ---------- Interrupteur ---------- */
  function toggleRow(label, checked, onChange, sub) {
    const input = h('input', { type: 'checkbox', checked: !!checked, onchange: () => onChange(input.checked) });
    return h('label', { class: 'row-toggle' },
      h('span', { class: 'rt-text' }, h('span', { class: 'rt-label', text: label }), sub ? h('small', { text: sub }) : null),
      h('span', { class: 'switch' }, input, h('i')));
  }

  /* ---------- Saisie d'un nombre ---------- */
  function numberDialog(cfg, done) {
    const input = h('input', {
      class: 'field', type: 'number', inputMode: 'decimal', step: 'any',
      value: cfg.value === null || cfg.value === undefined ? '' : String(cfg.value),
    });
    const err = h('div', { class: 'err' });
    const s = sheet(cfg.title);
    const submit = () => {
      const v = input.valueAsNumber;
      if (!isFinite(v)) { err.textContent = 'Saisissez un nombre.'; return; }
      if (v < cfg.min || v > cfg.max) { err.textContent = 'Valeur attendue entre ' + SC.fmt(cfg.min, cfg.dec) + ' et ' + SC.fmt(cfg.max, cfg.dec) + '.'; return; }
      s.close(); done(v);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    s.body.append(
      h('label', { class: 'lbl', text: cfg.label || '' }),
      h('div', { class: 'inline-unit' }, input, h('span', { text: cfg.unit || '' })),
      err,
      h('div', { class: 'btn-row' },
        cfg.allowNull ? h('button', { class: 'btn ghost', type: 'button', text: 'Aucune valeur (---)', onclick: () => { s.close(); done(null); } }) : null,
        h('button', { class: 'btn', type: 'button', text: 'Valider', onclick: submit })));
    setTimeout(() => { input.focus(); input.select(); }, 50);
  }

  /* ---------- Seuils d'alarme ---------- */
  function limitsEditor(getState, onPatch) {
    const st = getState();
    const wrap = h('div', { class: 'limits' });
    wrap.append(toggleRow('Alarmes sonores sur la tablette', st.alarmsSound, (v) => onPatch({ alarmsSound: v }),
      'Le bandeau d’alarme reste affiché même sans le son.'));
    const groups = { hr: ['hr'], spo2: ['spo2'], pa: ['sys', 'dia'], rr: ['rr'], temp: ['temp'], glu: ['glu'] };
    for (const tile of SC.TILES) {
      const block = h('div', { class: 'lim-block' });
      block.append(toggleRow(SC.TILE_LABEL[tile], st.alarmOn[tile], (v) => onPatch({ alarmOn: { [tile]: v } })));
      for (const p of groups[tile]) {
        const def = SC.PARAMS[p];
        const lim = st.limits[p];
        const mk = (idx) => {
          const inp = h('input', {
            class: 'field small', type: 'number', inputMode: 'decimal', step: 'any',
            value: String(lim[idx]), 'aria-label': def.label + (idx ? ' seuil haut' : ' seuil bas'),
          });
          inp.addEventListener('change', () => {
            const v = inp.valueAsNumber;
            const cur = getState().limits[p];
            if (!isFinite(v)) { inp.value = String(cur[idx]); return; }
            const next = cur.slice(); next[idx] = v;
            if (next[0] > next[1]) { inp.value = String(cur[idx]); toast('Le seuil bas doit rester inférieur au seuil haut.'); return; }
            onPatch({ limits: { [p]: next } });
          });
          return inp;
        };
        block.append(h('div', { class: 'lim-row' },
          h('span', { class: 'lim-name', text: tile === 'pa' ? def.label : '' }),
          h('span', { class: 'lim-lbl', text: 'bas' }), mk(0),
          h('span', { class: 'lim-lbl', text: 'haut' }), mk(1),
          h('span', { class: 'lim-unit', text: def.unit })));
      }
      wrap.append(block);
    }
    wrap.append(toggleRow('Rythme (TV, FV, asystolie)', st.alarmOn.rhythm, (v) => onPatch({ alarmOn: { rhythm: v } })));
    return wrap;
  }

  /* ---------- Choix de l'affichage ---------- */
  function displayEditor(getState, onPatch) {
    const st = getState();
    const section = (title, keys) => h('div', { class: 'disp-group' },
      h('h3', { text: title }),
      keys.map((k) => toggleRow(SC.ENABLE_LABEL[k], st.enabled[k], (v) => onPatch({ enabled: { [k]: v } }))));
    return h('div', null,
      section('Mesures', SC.TILES),
      section('Courbes', ['ecg', 'pleth', 'resp']),
      section('Bandeau', ['patient', 'clock']));
  }

  /* ---------- Habillages ---------- */
  function skinPicker(getState, onPatch) {
    const st = getState();
    const grid = h('div', { class: 'skins' });
    const buttons = [];
    for (const s of SC.SKINS) {
      const b = h('button', {
        class: 'skin-btn' + (st.skin === s.id ? ' on' : ''), type: 'button', 'aria-pressed': st.skin === s.id ? 'true' : 'false',
        onclick: () => { onPatch({ skin: s.id }); buttons.forEach((x) => { const on = x.dataset.id === s.id; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); }); },
        dataset: { id: s.id },
      },
      h('span', { class: 'sw' }, s.sw.map((c) => h('i', { style: 'background:' + c }))),
      h('span', { text: s.label }));
      buttons.push(b);
      grid.append(b);
    }
    return grid;
  }

  root.UI = { h, sheet, toast, toggleRow, numberDialog, limitsEditor, displayEditor, skinPicker };
})(typeof self !== 'undefined' ? self : this);
