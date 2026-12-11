/* Logique partagée : paramètres, profils, état, alarmes, utilitaires.
   Fonctionne dans le navigateur (global SC) et sous Node (tests). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Paramètres mesurés ---------- */
  const PARAMS = {
    hr:   { label: 'FC',       name: 'Fréquence cardiaque',      unit: 'bpm',  min: 0,   max: 250, step: 5,   dec: 0 },
    spo2: { label: 'SpO₂',     name: 'Saturation en oxygène',    unit: '%',    min: 40,  max: 100, step: 1,   dec: 0 },
    sys:  { label: 'PA sys.',  name: 'Pression artérielle systolique',  unit: 'mmHg', min: 30, max: 260, step: 5, dec: 0 },
    dia:  { label: 'PA dia.',  name: 'Pression artérielle diastolique', unit: 'mmHg', min: 15, max: 160, step: 5, dec: 0 },
    rr:   { label: 'FR',       name: 'Fréquence respiratoire',   unit: '/min', min: 0,   max: 70,  step: 2,   dec: 0 },
    temp: { label: 'T°',       name: 'Température',              unit: '°C',   min: 30,  max: 42,  step: 0.1, dec: 1 },
    glu:  { label: 'Glycémie', name: 'Glycémie',                 unit: 'g/L',  min: 0.1, max: 6,   step: 0.1, dec: 2 },
  };
  const PARAM_KEYS = Object.keys(PARAMS);

  // Les « vignettes » affichées sur le scope (la PA regroupe sys. et dia.)
  const TILES = ['hr', 'spo2', 'pa', 'rr', 'temp', 'glu'];
  const TILE_LABEL = { hr: 'FC', spo2: 'SpO₂', pa: 'PA', rr: 'FR', temp: 'T°', glu: 'Glycémie' };
  const TILE_OF = { hr: 'hr', spo2: 'spo2', sys: 'pa', dia: 'pa', rr: 'rr', temp: 'temp', glu: 'glu' };

  const ENABLE_KEYS = ['patient', 'clock', 'ecg', 'pleth', 'resp'].concat(TILES);
  const ENABLE_LABEL = {
    patient: 'Nom du patient', clock: 'Heure et date',
    ecg: 'Courbe ECG', pleth: 'Courbe de pléthysmographie', resp: 'Courbe de respiration',
    hr: 'FC', spo2: 'SpO₂', pa: 'PA', rr: 'FR', temp: 'T°', glu: 'Glycémie',
  };
  const ALARM_KEYS = TILES.concat(['rhythm']);
  const ALARM_LABEL = Object.assign({}, TILE_LABEL, { rhythm: 'Rythme (TV, FV, asystolie)' });

  const RHYTHMS = {
    sinus: 'Rythme sinusal',
    fa: 'Fibrillation atriale',
    tv: 'Tachycardie ventriculaire',
    fv: 'Fibrillation ventriculaire',
    asystolie: 'Asystolie',
  };
  const RHYTHM_SHORT = { sinus: 'Sinusal', fa: 'FA', tv: 'TV', fv: 'FV', asystolie: 'Asystolie' };

  /* ---------- Profils patient (valeurs indicatives de formation) ---------- */
  const PROFILES = {
    adulte: {
      label: 'Adulte',
      normal: { hr: 75, spo2: 98, sys: 120, dia: 75, rr: 16, temp: 36.8, glu: 1.0 },
      limits: { hr: [50, 120], spo2: [92, 100], sys: [90, 160], dia: [50, 100], rr: [8, 25], temp: [36, 38], glu: [0.7, 1.8] },
    },
    enfant: {
      label: 'Enfant',
      normal: { hr: 95, spo2: 98, sys: 100, dia: 60, rr: 22, temp: 36.8, glu: 0.9 },
      limits: { hr: [70, 130], spo2: [92, 100], sys: [80, 120], dia: [45, 80], rr: [15, 30], temp: [36, 38], glu: [0.7, 1.6] },
    },
    nourrisson: {
      label: 'Nourrisson',
      normal: { hr: 130, spo2: 98, sys: 90, dia: 55, rr: 36, temp: 36.8, glu: 0.9 },
      limits: { hr: [100, 180], spo2: [92, 100], sys: [70, 105], dia: [35, 70], rr: [25, 50], temp: [36, 38], glu: [0.6, 1.5] },
    },
  };

  /* ---------- Habillages du scope ---------- */
  const SKINS = [
    { id: 'hopital',   label: 'Scope hospitalier',     sw: ['#000000', '#2fe04a', '#38d6ff', '#ff4d4d'] },
    { id: 'rea',       label: 'Réanimation',           sw: ['#06101c', '#3dff7a', '#00c8ff', '#ff3b3b'] },
    { id: 'transport', label: 'Moniteur de transport', sw: ['#141414', '#ffffff', '#4ee1ff', '#ff6b6b'] },
    { id: 'defi',      label: 'Défibrillateur / SMUR', sw: ['#0b1a14', '#7dff9a', '#ffffff', '#ffd23f'] },
    { id: 'clair',     label: 'Mode clair',            sw: ['#f5f5ef', '#0b7d22', '#005fa8', '#c1121f'] },
  ];

  /* ---------- Utilitaires ---------- */
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const UNSAFE = { __proto__: 1, constructor: 1, prototype: 1 };

  function deepMerge(target, patch) {
    if (!patch || typeof patch !== 'object') return target;
    for (const k of Object.keys(patch)) {
      if (UNSAFE[k]) continue;
      const pv = patch[k];
      if (pv && typeof pv === 'object' && !Array.isArray(pv)) {
        if (!target[k] || typeof target[k] !== 'object' || Array.isArray(target[k])) target[k] = {};
        deepMerge(target[k], pv);
      } else {
        target[k] = Array.isArray(pv) ? pv.slice() : pv;
      }
    }
    return target;
  }

  /* Format français : virgule décimale, « --- » si pas de valeur */
  function fmt(v, dec) {
    if (v === null || v === undefined || !isFinite(v)) return '---';
    return Number(v).toFixed(dec || 0).replace('.', ',');
  }
  function fmtParam(k, v) { return fmt(v, PARAMS[k].dec); }
  function meanPA(sys, dia) {
    if (!isNum(sys) || !isNum(dia)) return null;
    return Math.round(dia + (sys - dia) / 3);
  }
  function round(k, v) {
    if (!isNum(v)) return null;
    const d = PARAMS[k].dec;
    const f = Math.pow(10, d);
    return Math.round(v * f) / f;
  }

  function genRoom() {
    let n;
    try { const a = new Uint32Array(1); crypto.getRandomValues(a); n = a[0] % 10000; }
    catch (e) { n = Math.floor(Math.random() * 10000); }
    return String(n).padStart(4, '0');
  }
  function genId() {
    return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  }

  /* ---------- État partagé (donneur d'ordre ⇄ scope) ---------- */
  function defaultState(profile) {
    profile = PROFILES[profile] ? profile : 'adulte';
    const pf = PROFILES[profile];
    const enabled = {}; ENABLE_KEYS.forEach((k) => { enabled[k] = true; });
    const alarmOn = {}; ALARM_KEYS.forEach((k) => { alarmOn[k] = true; });
    return {
      v: 1,
      patient: { name: '', bed: '', profile },
      rhythm: 'sinus',
      params: clone(pf.normal),
      enabled,
      limits: clone(pf.limits),
      alarmOn,
      alarmsSound: true,
      skin: 'hopital',
      jitter: true,
      clockOffset: null,
    };
  }

  /* Tout ce qui vient du réseau ou du stockage passe par ici. */
  function normalizeState(raw) {
    const d = defaultState(raw && raw.patient && raw.patient.profile);
    if (!raw || typeof raw !== 'object') return d;
    if (raw.patient && typeof raw.patient === 'object') {
      d.patient.name = str(raw.patient.name, 40);
      d.patient.bed = str(raw.patient.bed, 20);
    }
    if (RHYTHMS[raw.rhythm]) d.rhythm = raw.rhythm;
    if (raw.params && typeof raw.params === 'object') Object.assign(d.params, sanitizeParams(raw.params));
    if (raw.enabled && typeof raw.enabled === 'object') {
      for (const k of ENABLE_KEYS) if (typeof raw.enabled[k] === 'boolean') d.enabled[k] = raw.enabled[k];
    }
    if (raw.limits && typeof raw.limits === 'object') {
      for (const k of PARAM_KEYS) {
        const l = raw.limits[k];
        if (Array.isArray(l) && l.length === 2 && isNum(l[0]) && isNum(l[1])) {
          const lo = clamp(l[0], -1000, 1000), hi = clamp(l[1], -1000, 1000);
          d.limits[k] = [Math.min(lo, hi), Math.max(lo, hi)];
        }
      }
    }
    if (raw.alarmOn && typeof raw.alarmOn === 'object') {
      for (const k of ALARM_KEYS) if (typeof raw.alarmOn[k] === 'boolean') d.alarmOn[k] = raw.alarmOn[k];
    }
    if (typeof raw.alarmsSound === 'boolean') d.alarmsSound = raw.alarmsSound;
    if (SKINS.some((s) => s.id === raw.skin)) d.skin = raw.skin;
    if (typeof raw.jitter === 'boolean') d.jitter = raw.jitter;
    d.clockOffset = isNum(raw.clockOffset) ? clamp(raw.clockOffset, -3.2e11, 3.2e11) : null;
    return d;
  }

  function sanitizeParams(p) {
    const out = {};
    if (!p || typeof p !== 'object') return out;
    for (const k of PARAM_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(p, k)) continue;
      const v = p[k];
      if (v === null) out[k] = null;
      else if (isNum(v)) out[k] = clamp(v, PARAMS[k].min, PARAMS[k].max);
    }
    return out;
  }

  /* Applique un morceau d'état (ex. { limits: { hr: [50, 130] } }) et renvoie le nouvel état */
  function applyPatch(state, patch) {
    const merged = deepMerge(clone(state), patch);
    if (patch && patch.patient && PROFILES[patch.patient.profile]) merged.patient.profile = patch.patient.profile;
    const next = normalizeState(merged);
    if (patch && patch.patient && PROFILES[patch.patient.profile]) next.patient.profile = patch.patient.profile;
    return next;
  }

  /* Changement de profil : valeurs de référence + seuils d'alarme du profil */
  function profilePatch(profile) {
    const pf = PROFILES[profile];
    if (!pf) return null;
    return { patient: { profile }, limits: clone(pf.limits) };
  }

  /* ---------- Alarmes ---------- */
  const ALARM_NAME = { hr: 'FC', spo2: 'SpO₂', sys: 'PA SYS', dia: 'PA DIA', rr: 'FR', temp: 'T°', glu: 'GLYCÉMIE' };
  const RHYTHM_ALARM = { tv: 'TACHYCARDIE VENTRICULAIRE', fv: 'FIBRILLATION VENTRICULAIRE', asystolie: 'ASYSTOLIE' };

  /* values : valeurs affichées ; renvoie la liste triée (priorité haute d'abord) */
  function evalAlarms(values, rhythm, st) {
    const out = [];
    if (RHYTHM_ALARM[rhythm] && st.alarmOn.rhythm && (st.enabled.ecg || st.enabled.hr)) {
      out.push({ tile: 'hr', param: 'rhythm', kind: 'rhythm', prio: 'high', text: RHYTHM_ALARM[rhythm] });
    }
    for (const p of PARAM_KEYS) {
      const tile = TILE_OF[p];
      if (!st.enabled[tile] || !st.alarmOn[tile]) continue;
      const v = values[p];
      if (!isNum(v)) continue;
      const lim = st.limits[p];
      if (!lim) continue;
      const lo = lim[0], hi = lim[1];
      let kind = null, over = 0;
      const range = Math.max(hi - lo, 1e-6);
      if (v < lo) { kind = 'low'; over = (lo - v) / range; }
      else if (v > hi) { kind = 'high'; over = (v - hi) / range; }
      if (!kind) continue;
      out.push({
        tile, param: p, kind, prio: over >= 0.3 ? 'high' : 'med',
        text: ALARM_NAME[p] + (kind === 'low' ? ' BASSE' : ' HAUTE'),
      });
    }
    out.sort((a, b) => (a.prio === b.prio ? 0 : a.prio === 'high' ? -1 : 1));
    return out;
  }

  /* ---------- Scénarios : état cumulé à l'étape i ---------- */
  function foldScenario(sc, upto, baseParams, baseRhythm) {
    const params = Object.assign({}, baseParams);
    let rhythm = baseRhythm || 'sinus';
    for (let i = 0; i <= upto && i < sc.steps.length; i++) {
      const st = sc.steps[i];
      for (const k of Object.keys(st.set || {})) params[k] = st.set[k];
      if (st.rhythm) rhythm = st.rhythm;
    }
    return { params, rhythm };
  }

  /* ---------- Stockage local ---------- */
  const store = {
    get(key, fallback) {
      try { const s = localStorage.getItem('scopeSim.' + key); return s == null ? fallback : JSON.parse(s); }
      catch (e) { return fallback; }
    },
    set(key, val) { try { localStorage.setItem('scopeSim.' + key, JSON.stringify(val)); } catch (e) { /* plein ou refusé */ } },
    del(key) { try { localStorage.removeItem('scopeSim.' + key); } catch (e) { /* rien */ } },
  };

  return {
    PARAMS, PARAM_KEYS, TILES, TILE_LABEL, TILE_OF, ENABLE_KEYS, ENABLE_LABEL, ALARM_KEYS, ALARM_LABEL,
    RHYTHMS, RHYTHM_SHORT, PROFILES, SKINS,
    clamp, isNum, clone, str, deepMerge, fmt, fmtParam, meanPA, round, genRoom, genId,
    defaultState, normalizeState, sanitizeParams, applyPatch, profilePatch,
    evalAlarms, foldScenario, store,
  };
});
