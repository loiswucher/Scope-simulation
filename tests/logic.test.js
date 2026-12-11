'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const SC = require('../app/js/common.js');
const ENG = require('../app/js/engine.js');
const SCN = require('../app/js/scenarios.js');

/* ---------- Format français ---------- */
test('formats : virgule décimale et --- si pas de valeur', () => {
  assert.equal(SC.fmtParam('temp', 36.8), '36,8');
  assert.equal(SC.fmtParam('glu', 1.05), '1,05');
  assert.equal(SC.fmtParam('glu', 1), '1,00');
  assert.equal(SC.fmtParam('hr', 75.4), '75');
  assert.equal(SC.fmtParam('hr', null), '---');
  assert.equal(SC.PARAMS.glu.unit, 'g/L');
  assert.equal(SC.PARAMS.sys.unit, 'mmHg');
});
test('PA moyenne', () => {
  assert.equal(SC.meanPA(120, 80), 93);
  assert.equal(SC.meanPA(null, 80), null);
});

/* ---------- État ---------- */
test('état par défaut cohérent avec le profil', () => {
  const s = SC.defaultState('nourrisson');
  assert.equal(s.patient.profile, 'nourrisson');
  assert.equal(s.params.hr, 130);
  assert.deepEqual(s.limits.hr, [100, 180]);
  assert.ok(SC.ENABLE_KEYS.every((k) => s.enabled[k] === true));
});
test('normalizeState : rejette les valeurs aberrantes et la pollution de prototype', () => {
  const evil = JSON.parse('{"__proto__":{"x":1},"params":{"hr":9999,"spo2":"abc","temp":-5},"skin":"<img>","rhythm":"zzz","patient":{"name":"' + 'a'.repeat(100) + '"}}');
  const s = SC.normalizeState(evil);
  assert.equal(s.params.hr, 250);
  assert.equal(s.params.spo2, 98);
  assert.equal(s.params.temp, 30);
  assert.equal(s.skin, 'hopital');
  assert.equal(s.rhythm, 'sinus');
  assert.equal(s.patient.name.length, 40);
  assert.equal({}.x, undefined);
});
test('applyPatch : modifie les seuils et accepte null', () => {
  let s = SC.defaultState();
  s = SC.applyPatch(s, { limits: { hr: [60, 110] }, params: { hr: null } });
  assert.deepEqual(s.limits.hr, [60, 110]);
  assert.equal(s.params.hr, null);
  assert.deepEqual(s.limits.spo2, [92, 100]);
});
test('changement de profil : seuils du profil', () => {
  let s = SC.defaultState();
  s = SC.applyPatch(s, SC.profilePatch('enfant'));
  assert.equal(s.patient.profile, 'enfant');
  assert.deepEqual(s.limits.hr, [70, 130]);
});

/* ---------- Alarmes ---------- */
test('alarmes : seuils, priorité, vignettes masquées', () => {
  const s = SC.defaultState();
  let a = SC.evalAlarms(SC.clone(s.params), 'sinus', s);
  assert.equal(a.length, 0);
  a = SC.evalAlarms(Object.assign({}, s.params, { spo2: 88, hr: 125 }), 'sinus', s);
  assert.deepEqual(a.map((x) => x.text).sort(), ['FC HAUTE', 'SpO₂ BASSE']);
  assert.equal(a.find((x) => x.param === 'spo2').prio, 'high');
  assert.equal(a.find((x) => x.param === 'hr').prio, 'med');
  assert.equal(a[0].prio, 'high');
  s.enabled.spo2 = false;
  a = SC.evalAlarms(Object.assign({}, s.params, { spo2: 80 }), 'sinus', s);
  assert.equal(a.length, 0);
  s.alarmOn.rhythm = true;
  a = SC.evalAlarms({ hr: null, spo2: null, sys: null, dia: null, rr: null, temp: 36.8, glu: 1 }, 'fv', s);
  assert.equal(a.length, 1);
  assert.equal(a[0].text, 'FIBRILLATION VENTRICULAIRE');
  s.alarmOn.rhythm = false;
  assert.equal(SC.evalAlarms(s.params, 'asystolie', s).length, 0);
});
test('alarme glycémie en g/L', () => {
  const s = SC.defaultState();
  const a = SC.evalAlarms(Object.assign({}, s.params, { glu: 0.4 }), 'sinus', s);
  assert.equal(a[0].text, 'GLYCÉMIE BASSE');
});

/* ---------- Transitions ---------- */
test('transition progressive sur la durée demandée', () => {
  const v = ENG.createValues({ hr: 60, spo2: 98 });
  ENG.setTargets(v, { hr: 120 }, 10000, 0);
  ENG.stepValues(v, 0);
  assert.equal(v.cur.hr, 60);
  ENG.stepValues(v, 5000);
  assert.ok(Math.abs(v.cur.hr - 90) < 0.01, 'à mi-parcours ≈ 90, obtenu ' + v.cur.hr);
  ENG.stepValues(v, 2500);
  assert.ok(v.cur.hr < 90 + 1, 'ne revient pas en arrière dans le temps simulé');
  ENG.stepValues(v, 10000);
  assert.equal(v.cur.hr, 120);
  assert.deepEqual(Object.keys(v.tw), []);
});
test('transition : retour de cible en cours de route repart de la valeur courante', () => {
  const v = ENG.createValues({ hr: 60 });
  ENG.setTargets(v, { hr: 120 }, 10000, 0);
  ENG.stepValues(v, 5000);
  const mid = v.cur.hr;
  ENG.setTargets(v, { hr: 60 }, 10000, 5000);
  ENG.stepValues(v, 5000);
  assert.equal(v.cur.hr, mid);
  ENG.stepValues(v, 15000);
  assert.equal(v.cur.hr, 60);
});
test('valeur absente (null) : immédiate dans les deux sens', () => {
  const v = ENG.createValues({ hr: 75 });
  ENG.setTargets(v, { hr: null }, 10000, 0);
  assert.equal(v.cur.hr, null);
  ENG.setTargets(v, { hr: 80 }, 10000, 100);
  assert.equal(v.cur.hr, 80);
});

/* ---------- Courbes ---------- */
function runGen(rhythm, ctxOver, seconds, rate) {
  const gen = ENG.createGenerator(7);
  const ctx = Object.assign({ rhythm, hr: 60, spo2: 98, sys: 120, dia: 80, rr: 15 }, ctxOver || {});
  const ecg = [], pl = [], beats = [];
  const dt = 1 / (rate || 250);
  for (let t = 0; t < seconds; t += dt) {
    gen.schedule(t, ctx);
    ecg.push(gen.ecg(t, ctx));
    pl.push(gen.pleth(t, ctx));
    gen.takeBeats(t).forEach((b) => beats.push(b));
  }
  return { ecg, pl, beats, gen };
}
test('ECG sinusal à 60/min : ~10 battements en 10 s, R ≈ 1', () => {
  const r = runGen('sinus', {}, 10.5);
  assert.ok(r.beats.length >= 9 && r.beats.length <= 11, 'battements : ' + r.beats.length);
  assert.ok(Math.max(...r.ecg) > 0.9 && Math.max(...r.ecg) < 1.3);
  assert.ok(Math.min(...r.ecg) > -0.6);
});
test('FC 120 : environ deux fois plus de battements', () => {
  const r = runGen('sinus', { hr: 120 }, 10.5);
  assert.ok(r.beats.length >= 19 && r.beats.length <= 22, 'battements : ' + r.beats.length);
});
test('fibrillation atriale : intervalles irréguliers', () => {
  const r = runGen('fa', { hr: 100 }, 20);
  const iv = r.beats.slice(1).map((b, i) => b.t - r.beats[i].t);
  const mean = iv.reduce((a, b) => a + b, 0) / iv.length;
  const sd = Math.sqrt(iv.reduce((a, b) => a + (b - mean) ** 2, 0) / iv.length);
  assert.ok(sd / mean > 0.12, 'variabilité ' + (sd / mean).toFixed(3));
});
test('FV et asystolie : aucun battement, pléthysmographie plate', () => {
  for (const rh of ['fv', 'asystolie']) {
    const r = runGen(rh, { hr: null, spo2: null, sys: null, dia: null }, 5);
    assert.equal(r.beats.length, 0, rh);
    assert.ok(Math.max(...r.pl) === 0, 'pléthysmo plate pour ' + rh);
  }
  const fv = runGen('fv', {}, 5);
  assert.ok(Math.max(...fv.ecg) - Math.min(...fv.ecg) > 0.8, 'FV : activité chaotique');
  const as = runGen('asystolie', {}, 5);
  assert.ok(Math.max(...as.ecg) - Math.min(...as.ecg) < 0.15, 'asystolie : ligne quasi plate');
});
test('pléthysmographie : un pouls par battement, amplitude ∝ pression pulsée', () => {
  const big = runGen('sinus', { sys: 140, dia: 70 }, 6);
  const small = runGen('sinus', { sys: 80, dia: 65 }, 6);
  assert.ok(Math.max(...big.pl) > Math.max(...small.pl) * 1.5);
  const noSpo2 = runGen('sinus', { spo2: null }, 6);
  assert.equal(Math.max(...noSpo2.pl), 0);
});
test('changement de rythme : plus de battements après passage en FV', () => {
  const gen = ENG.createGenerator(3);
  const ctx = { rhythm: 'sinus', hr: 75, spo2: 98, sys: 120, dia: 80, rr: 16 };
  let t = 0;
  for (; t < 3; t += 0.01) gen.schedule(t, ctx);
  ctx.rhythm = 'fv';
  gen.schedule(t, ctx);
  assert.ok(gen.beats.every((b) => b.t <= t + 1e-9));
  ctx.rhythm = 'sinus';
  gen.schedule(t + 0.01, ctx);
  assert.ok(gen.beats.some((b) => b.t > t));
});
test('respiration : cycles selon la FR', () => {
  const gen = ENG.createGenerator(1);
  const ctx = { rhythm: 'sinus', rr: 30 };
  let peaks = 0, prev = 0, up = false;
  for (let t = 0; t < 10; t += 0.01) {
    const v = gen.resp(t, ctx);
    if (v > prev) up = true; else if (up && v < prev) { peaks++; up = false; }
    prev = v;
  }
  assert.ok(peaks >= 4 && peaks <= 6, 'cycles en 10 s à 30/min : ' + peaks);
  const flat = ENG.createGenerator(1);
  assert.equal(flat.resp(1, { rr: null }), 0);
});
test('variations naturelles : bornées', () => {
  const j = ENG.createJitter(5);
  for (let t = 0; t < 600000; t += 1000) {
    const o = j.update(t);
    assert.ok(Math.abs(o.hr) <= 1 && Math.abs(o.rr) <= 1 && o.spo2 <= 0 && o.spo2 >= -1);
  }
});

/* ---------- Scénarios ---------- */
test('scénarios intégrés : valides, 8 au total, glycémie en g/L plausible', () => {
  assert.equal(SCN.BUILTIN.length, 8);
  for (const sc of SCN.BUILTIN) {
    const clean = SCN.sanitize(sc);
    assert.equal(clean.name, sc.name);
    assert.deepEqual(clean.steps.map((s) => s.set), sc.steps.map((s) => s.set), sc.name);
    for (const s of sc.steps) {
      for (const k of Object.keys(s.set)) {
        const v = s.set[k];
        if (v !== null) assert.ok(v >= SC.PARAMS[k].min && v <= SC.PARAMS[k].max, sc.name + ' ' + k);
      }
    }
  }
  const hypo = SCN.BUILTIN.find((s) => s.id === 'b-hypoglycemie');
  assert.ok(hypo.steps.every((s) => s.set.glu === undefined || s.set.glu < 6));
});
test('état cumulé d’un scénario (aller-retour entre étapes)', () => {
  const sc = SCN.BUILTIN.find((s) => s.id === 'b-arret-fv');
  const base = SCN.baseFor(sc, 'adulte');
  const s1 = SC.foldScenario(sc, 1, base, 'sinus');
  assert.equal(s1.rhythm, 'tv');
  assert.equal(s1.params.hr, 190);
  assert.equal(s1.params.temp, 36.8);
  const s2 = SC.foldScenario(sc, 2, base, 'sinus');
  assert.equal(s2.rhythm, 'fv');
  assert.equal(s2.params.hr, null);
  const s3 = SC.foldScenario(sc, 3, base, 'sinus');
  assert.equal(s3.rhythm, 'sinus');
  assert.equal(s3.params.hr, 55);
  const back = SC.foldScenario(sc, 1, base, 'sinus');
  assert.deepEqual(back, s1);
});
test('scénario « retour à la normale » suit le profil courant', () => {
  const sc = SCN.BUILTIN.find((s) => s.id === 'b-normal');
  const base = SCN.baseFor(sc, 'enfant');
  assert.equal(SC.foldScenario(sc, 0, base, 'fv').params.hr, 95);
  assert.equal(SC.foldScenario(sc, 0, base, 'fv').rhythm, 'sinus');
});
test('import de scénario : nettoyage', () => {
  const bad = { name: '<b>x</b>'.repeat(30), profile: 'martien', steps: [{ label: 5, dur: 9999, wait: -3, rhythm: 'x', set: { hr: 1e9, foo: 1, spo2: null } }, 'zzz', null] };
  const c = SCN.sanitize(bad);
  assert.equal(c.profile, 'any');
  assert.ok(c.name.length <= 60);
  assert.equal(c.steps.length, 1);
  assert.equal(c.steps[0].dur, 120);
  assert.equal(c.steps[0].wait, 0);
  assert.equal(c.steps[0].rhythm, null);
  assert.deepEqual(c.steps[0].set, { hr: 250, spo2: null });
  assert.equal(SCN.sanitize('nope'), null);
  assert.equal(SCN.sanitize({ steps: [] }).steps.length, 1);
});
