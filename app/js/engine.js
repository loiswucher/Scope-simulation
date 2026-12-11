/* Moteur de simulation : transitions progressives, variations naturelles,
   génération des courbes ECG / pléthysmographie / respiration.
   Global ENG dans le navigateur, module sous Node (tests). Temps en secondes (courbes) ou ms (valeurs). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ENG = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const ease = (p) => p * p * (3 - 2 * p); // départ et arrivée en douceur

  function makeRng(seed) {
    let s = (seed || 123456789) >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- Valeurs et transitions ---------- */
  function createValues(initial) {
    return { cur: Object.assign({}, initial), target: Object.assign({}, initial), tw: {} };
  }

  /* Une valeur « absente » (null) s'applique tout de suite ; sinon glissement sur durMs. */
  function setTargets(vals, targets, durMs, nowMs) {
    for (const k of Object.keys(targets)) {
      const to = targets[k];
      vals.target[k] = to;
      const from = vals.cur[k];
      if (to === null || from === null || from === undefined || !(durMs > 0) || Math.abs(to - from) < 1e-9) {
        vals.cur[k] = to;
        delete vals.tw[k];
      } else {
        vals.tw[k] = { from, to, start: nowMs, dur: durMs };
      }
    }
  }

  function stepValues(vals, nowMs) {
    let moving = false;
    for (const k of Object.keys(vals.tw)) {
      const w = vals.tw[k];
      const p = clamp((nowMs - w.start) / w.dur, 0, 1);
      vals.cur[k] = w.from + (w.to - w.from) * ease(p);
      if (p >= 1) { vals.cur[k] = w.to; delete vals.tw[k]; } else moving = true;
    }
    return moving;
  }

  /* Petites variations naturelles, appliquées à l'affichage uniquement */
  function createJitter(seed) {
    const rnd = makeRng(seed || 987654321);
    const off = { hr: 0, rr: 0, spo2: 0 };
    let next = 0;
    return {
      update(nowMs) {
        if (nowMs >= next) {
          next = nowMs + 2500 + rnd() * 2500;
          off.hr = Math.round((rnd() - 0.5) * 3);
          off.rr = Math.round((rnd() - 0.5) * 2);
          off.spo2 = rnd() < 0.35 ? -1 : 0;
        }
        return off;
      },
    };
  }

  /* ---------- Générateur de courbes ---------- */
  const g = (x, mu, sigma) => { const z = (x - mu) / sigma; return Math.exp(-0.5 * z * z); };
  const gam = (x, p) => (x > 0 ? (x / p) * Math.exp(1 - x / p) : 0); // impulsion à pic = 1
  const hash = (t) => { const n = Math.sin(t * 12989.8) * 43758.5453; return n - Math.floor(n) - 0.5; };

  function isBeating(rhythm) { return rhythm === 'sinus' || rhythm === 'fa' || rhythm === 'tv'; }

  function perfusing(ctx) {
    return isBeating(ctx.rhythm) && ctx.spo2 != null && ctx.sys != null && ctx.sys >= 40;
  }

  function createGenerator(seed) {
    const rnd = makeRng(seed || 424242);
    const gen = {
      beats: [],
      lastRhythm: null,
      respPhase: 0,
      respT: null,
    };

    /* Programme les battements à venir (≈0,8 s d'avance) */
    gen.schedule = function (now, ctx) {
      if (gen.lastRhythm !== ctx.rhythm) {
        gen.beats = gen.beats.filter((b) => b.t <= now);
        gen.lastRhythm = ctx.rhythm;
      }
      // on oublie les battements anciens (et on repart de zéro après une longue interruption)
      while (gen.beats.length && gen.beats[0].t < now - 4) gen.beats.shift();
      if (gen.beats.length && gen.beats[gen.beats.length - 1].t < now - 2) gen.beats = [];
      if (!isBeating(ctx.rhythm)) return;

      const bpm = clamp(ctx.hr != null ? ctx.hr : (ctx.rhythm === 'tv' ? 180 : 70), 20, 250);
      const horizon = now + 0.8;
      let last = gen.beats.length ? gen.beats[gen.beats.length - 1].t : null;
      if (last === null) {
        const iv0 = 60 / bpm;
        gen.beats.push(makeBeat(now + 0.3, iv0, ctx));
        last = now + 0.3;
      }
      let guard = 0;
      while (last < horizon && guard++ < 50) {
        let iv = 60 / bpm;
        if (ctx.rhythm === 'fa') iv *= 0.6 + rnd() * 0.85;
        else iv *= 1 + (rnd() - 0.5) * 0.03;
        last += iv;
        gen.beats.push(makeBeat(last, iv, ctx));
      }
    };

    function makeBeat(t, rrPrev, ctx) {
      const pp = ctx.sys != null && ctx.dia != null ? ctx.sys - ctx.dia : 40;
      let amp = clamp(pp / 45, 0.15, 1.5);
      if (ctx.rhythm === 'fa') amp *= 0.6 + 0.45 * rnd();
      if (ctx.rhythm === 'tv') amp *= 0.8;
      return { t, rrPrev, amp, pulse: perfusing(ctx), kind: ctx.rhythm, fired: false };
    }

    /* Battements « tombés » depuis le dernier appel (pour les bips) */
    gen.takeBeats = function (now) {
      const out = [];
      for (const b of gen.beats) if (!b.fired && b.t <= now) { b.fired = true; out.push(b); }
      return out;
    };

    function beatShape(b, x) {
      if (b.kind === 'tv') {
        return 1.0 * g(x, 0, 0.05) - 0.75 * g(x, 0.12, 0.06) + 0.15 * g(x, -0.07, 0.05);
      }
      const rr = Math.max(0.2, b.rrPrev);
      const tC = 0.12 + 0.2 * Math.sqrt(rr);
      let v = -0.12 * g(x, -0.028, 0.010)
        + 1.0 * g(x, 0, 0.011)
        - 0.22 * g(x, 0.030, 0.011)
        + 0.28 * g(x, tC, 0.045);
      if (b.kind === 'sinus') v += 0.12 * g(x, -Math.min(0.16, rr * 0.28), 0.022);
      return v;
    }

    gen.ecg = function (t, ctx) {
      const wander = 0.025 * Math.sin(TAU * 0.22 * t) + 0.02 * Math.sin(TAU * 0.13 * t + 1);
      const noise = 0.012 * hash(t);
      const kind = ctx.rhythm;
      if (kind === 'fv') {
        return 0.55 * Math.sin(TAU * 4.6 * t) * (0.7 + 0.3 * Math.sin(TAU * 0.31 * t))
          + 0.35 * Math.sin(TAU * 6.9 * t + 1.1) * (0.6 + 0.4 * Math.sin(TAU * 0.17 * t + 2))
          + 0.2 * Math.sin(TAU * 3.1 * t + 0.4) + noise;
      }
      if (kind === 'asystolie') return wander * 1.2 + noise * 0.6;
      let v = 0;
      for (const b of gen.beats) {
        const x = t - b.t;
        if (x > -0.4 && x < 0.7) v += beatShape(b, x);
      }
      if (kind === 'fa') v += 0.05 * Math.sin(TAU * 6.3 * t) + 0.04 * Math.sin(TAU * 8.7 * t + 1.3);
      return v + wander + noise;
    };

    gen.pleth = function (t) {
      let v = 0;
      for (const b of gen.beats) {
        if (!b.pulse) continue;
        const tau = t - b.t - 0.15;
        if (tau > 0 && tau < 1.6) v += b.amp * (gam(tau, 0.12) + 0.32 * gam(tau - 0.28, 0.12));
      }
      return v;
    };

    gen.resp = function (t, ctx) {
      if (gen.respT === null) gen.respT = t;
      const dt = clamp(t - gen.respT, 0, 0.2);
      gen.respT = t;
      const f = ctx.rr ? ctx.rr / 60 : 0;
      gen.respPhase += f * dt;
      if (!f) return 0;
      const u = gen.respPhase % 1;
      const s = Math.sin(Math.PI * Math.pow(u, 0.85));
      return s * s;
    };

    return gen;
  }

  return {
    clamp, ease, makeRng, createValues, setTargets, stepValues, createJitter,
    createGenerator, isBeating, perfusing,
  };
});
