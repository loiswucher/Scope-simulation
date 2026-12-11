/* Écran Scope (tablette) : affiche, anime, sonne. Reçoit ses ordres du donneur d'ordre. */
(function () {
  'use strict';
  const h = UI.h;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  const LOCAL = new URLSearchParams(location.search).get('local') === '1';
  const LAYOUT = { hopital: 'side', rea: 'side', transport: 'bottom', defi: 'bottom', clair: 'side' };
  const SWEEP = 6; // secondes pour traverser l'écran
  const PILOT_TIMEOUT = 60000;

  /* ---------- État ---------- */
  let room = SC.store.get('room', null);
  if (typeof room !== 'string' || !/^\d{4}$/.test(room)) { room = SC.genRoom(); SC.store.set('room', room); }
  let state = SC.normalizeState(SC.store.get('scopeState', null));
  const prefs = Object.assign({ volume: 0.7, beep: true }, SC.store.get('scopePrefs', {}));
  const vals = ENG.createValues(state.params);
  const gen = ENG.createGenerator();
  const jit = ENG.createJitter();
  const waveCtx = { rhythm: state.rhythm, hr: null, spo2: null, sys: null, dia: null, rr: null };
  let lastPilotMsg = 0;
  let synced = false; // a reçu au moins un état complet du donneur d'ordre
  let linkStatus = 'connecting';
  let link = null;

  let saveTimer = null;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => SC.store.set('scopeState', state), 400);
  }
  function savePrefs() { SC.store.set('scopePrefs', prefs); }

  /* ---------- Son ---------- */
  let actx = null, master = null, started = false;
  function startAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      actx = actx || new AC();
      if (actx.state === 'suspended') actx.resume();
      if (!master) { master = actx.createGain(); master.gain.value = prefs.volume; master.connect(actx.destination); }
    } catch (e) { /* pas de son */ }
  }
  const audioReady = () => !!(actx && master && actx.state === 'running');
  function tone(freq, at, dur, vol, type) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.006);
    g.gain.setValueAtTime(vol, Math.max(at + 0.007, at + dur - 0.02));
    g.gain.linearRampToValueAtTime(0, at + dur);
    o.connect(g); g.connect(master);
    o.start(at); o.stop(at + dur + 0.03);
  }
  function pulseBeep(spo2) {
    if (!audioReady()) return;
    const f = spo2 == null ? 880 : SC.clamp(1000 - (100 - spo2) * 18, 560, 1000);
    tone(f, actx.currentTime, 0.07, 0.3, 'sine');
  }
  function alarmBurst(prio) {
    if (!audioReady()) return;
    const t = actx.currentTime;
    if (prio === 'high') { for (let i = 0; i < 5; i++) tone(i % 2 ? 1046 : 880, t + i * 0.17, 0.12, 0.42, 'triangle'); }
    else { for (let i = 0; i < 3; i++) tone(660, t + i * 0.3, 0.2, 0.36, 'triangle'); }
  }

  /* ---------- Courbes ---------- */
  class Trace {
    constructor(el, kind, fn, map) {
      this.el = el; this.kind = kind; this.fn = fn; this.map = map;
      this.canvas = $('canvas', el); this.ctx = this.canvas.getContext('2d');
      this.W = 0; this.H = 0; this.t = null; this.x = 0; this.lastY = null; this.color = '#2f2'; this.lw = 2;
      this.resize();
    }
    setColor() {
      const cs = getComputedStyle(document.body);
      this.color = cs.getPropertyValue('--c-' + this.kind).trim() || '#2fe04a';
      this.lw = parseFloat(cs.getPropertyValue('--line-w')) || 2.2;
    }
    reset() { this.t = null; this.x = 0; this.lastY = null; if (this.W) this.ctx.clearRect(0, 0, this.W, this.H); }
    resize() {
      const dpr = window.devicePixelRatio || 1;
      const r = this.canvas.getBoundingClientRect();
      const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
      if (W === this.W && H === this.H) return;
      this.W = W; this.H = H; this.dpr = dpr;
      this.canvas.width = Math.max(W, 1); this.canvas.height = Math.max(H, 1);
      this.setColor();
      this.reset();
    }
    advance(now) {
      const W = this.W, H = this.H;
      if (W < 8 || H < 8) { this.t = null; return; }
      const dt = SWEEP / W;
      const c = this.ctx;
      if (this.t === null || now - this.t > 1.5) { this.t = now; this.x = 0; this.lastY = null; c.clearRect(0, 0, W, H); }
      c.strokeStyle = this.color; c.lineWidth = this.lw * (this.dpr || 1); c.lineJoin = 'round'; c.lineCap = 'round';
      const gap = Math.max(8, Math.round(W * 0.03));
      let n = 0;
      while (this.t + dt <= now && n++ < 3000) {
        this.t += dt;
        const y = SC.clamp(this.map(this.fn(this.t)) * H, 2, H - 2);
        c.clearRect(this.x, 0, gap + 2, H);
        c.beginPath();
        if (this.lastY === null) c.moveTo(this.x, y); else c.moveTo(this.x - 1, this.lastY);
        c.lineTo(this.x, y);
        c.stroke();
        this.lastY = y;
        this.x += 1;
        if (this.x >= W) { this.x = 0; this.lastY = null; }
      }
    }
  }
  const traceEls = { ecg: $('.trace[data-k="ecg"]'), pleth: $('.trace[data-k="pleth"]'), resp: $('.trace[data-k="resp"]') };
  const traces = {
    ecg: new Trace(traceEls.ecg, 'ecg', (t) => gen.ecg(t, waveCtx), (v) => 0.66 - 0.46 * v),
    pleth: new Trace(traceEls.pleth, 'pleth', (t) => gen.pleth(t, waveCtx), (v) => 0.86 - 0.7 * v),
    resp: new Trace(traceEls.resp, 'resp', (t) => gen.resp(t, waveCtx), (v) => 0.84 - 0.62 * v),
  };
  function resizeAll() { Object.keys(traces).forEach((k) => traces[k].resize()); }
  window.addEventListener('resize', resizeAll);
  if (window.ResizeObserver) { const ro = new ResizeObserver(resizeAll); Object.keys(traceEls).forEach((k) => ro.observe(traceEls[k])); }

  /* ---------- Éléments ---------- */
  const tiles = {};
  $$('.tile').forEach((el) => {
    tiles[el.dataset.k] = { root: el, tv: $('.tv', el), hi: $('.hi', el), lo: $('.lo', el), tlim: $('.tlim', el), s: $('.s', el), d: $('.d', el), tm: $('.tm', el), heart: $('.heart', el) };
  });
  const els = { main: $('#main'), patient: $('#patient'), pn: $('#patient .pn'), pb: $('#patient .pb'), alarm: $('#alarm'), clock: $('#clock'), time: $('#clock .time'), date: $('#clock .date'), dot: $('#link-dot'), wait: $('#wait') };
  function setText(el, txt) { if (el._t !== txt) { el._t = txt; el.textContent = txt; } }


  /* ---------- Rendu de la configuration ---------- */
  function applySkin() {
    document.body.dataset.skin = state.skin;
    document.body.dataset.layout = LAYOUT[state.skin] || 'side';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = state.skin === 'clair' ? '#f5f5ef' : '#000000';
    requestAnimationFrame(() => { Object.keys(traces).forEach((k) => { traces[k].setColor(); traces[k].W = 0; traces[k].resize(); }); });
  }
  function applyEnabled() {
    const e = state.enabled;
    ['ecg', 'pleth', 'resp'].forEach((k) => traceEls[k].classList.toggle('hidden', !e[k]));
    SC.TILES.forEach((k) => tiles[k].root.classList.toggle('hidden', !e[k]));
    els.patient.classList.toggle('hidden', !e.patient);
    els.clock.classList.toggle('hidden', !e.clock);
    els.main.classList.toggle('no-traces', !(e.ecg || e.pleth || e.resp));
    els.main.classList.toggle('no-nums', !SC.TILES.some((k) => e[k]));
    requestAnimationFrame(resizeAll);
  }
  function renderPatient() {
    const p = state.patient;
    setText(els.pn, p.name || '');
    setText(els.pb, [p.bed, SC.PROFILES[p.profile].label].filter(Boolean).join(' · '));
  }
  function renderLimits() {
    const L = state.limits, f = SC.fmtParam;
    ['hr', 'spo2', 'rr', 'temp', 'glu'].forEach((k) => {
      setText(tiles[k].hi, f(k, L[k][1]));
      setText(tiles[k].lo, f(k, L[k][0]));
    });
    setText(tiles.pa.hi, f('sys', L.sys[1]) + '/' + f('dia', L.dia[1]));
    setText(tiles.pa.lo, f('sys', L.sys[0]) + '/' + f('dia', L.dia[0]));
    SC.TILES.forEach((k) => { tiles[k].tlim.style.visibility = state.alarmOn[k] ? 'visible' : 'hidden'; });
  }
  function renderAll() { applySkin(); applyEnabled(); renderPatient(); renderLimits(); }

  /* ---------- Valeurs affichées ---------- */
  function paramTargets(params, durMs) {
    const diff = {};
    SC.PARAM_KEYS.forEach((k) => { if (vals.target[k] !== params[k] || vals.cur[k] === undefined) diff[k] = params[k]; });
    if (Object.keys(diff).length) ENG.setTargets(vals, diff, durMs, performance.now());
    state.params = Object.assign({}, vals.target);
  }
  function shown(k, off) {
    let v = vals.cur[k];
    if (v === null || v === undefined) return null;
    if (off) {
      if (k === 'hr' && v > 0) v += off.hr;
      else if (k === 'rr' && v > 0) v += off.rr;
      else if (k === 'spo2' && v <= 100) v = Math.min(100, v + off.spo2);
    }
    return SC.round(k, v);
  }
  function renderNumbers(off) {
    const f = SC.fmtParam;
    const hr = shown('hr', off), sp = shown('spo2', off), rr = shown('rr', off);
    setText(tiles.hr.tv, f('hr', hr));
    setText(tiles.spo2.tv, f('spo2', sp));
    setText(tiles.rr.tv, f('rr', rr));
    setText(tiles.temp.tv, f('temp', shown('temp')));
    setText(tiles.glu.tv, f('glu', shown('glu')));
    const sys = shown('sys'), dia = shown('dia');
    setText(tiles.pa.s, f('sys', sys));
    setText(tiles.pa.d, f('dia', dia));
    const m = SC.meanPA(sys, dia);
    setText(tiles.pa.tm, m === null ? '' : '(' + m + ')');
  }

  /* ---------- Alarmes ---------- */
  let alarms = [];
  let alarmSig = '';
  let pausedUntil = 0;
  let nextSound = 0;
  let lastTopPrio = null;
  let blinkPhase = -1;
  function evalAlarmsTick(nowMs) {
    alarms = SC.evalAlarms(vals.cur, state.rhythm, state);
    const sig = alarms.map((a) => a.tile + a.prio).join(',');
    if (sig !== alarmSig) {
      alarmSig = sig;
      SC.TILES.forEach((k) => tiles[k].root.classList.remove('al-med', 'al-high', 'inv'));
      for (const a of alarms) {
        const cl = tiles[a.tile].root.classList;
        if (a.prio === 'high') { cl.remove('al-med'); cl.add('al-high'); } else if (!cl.contains('al-high')) cl.add('al-med');
      }
      blinkPhase = -1;
    }
    const top = alarms[0] || null;
    const topPrio = top ? top.prio : null;
    if (topPrio !== lastTopPrio) { if (topPrio === 'high' || lastTopPrio === null) nextSound = 0; lastTopPrio = topPrio; }
    if (!top) nextSound = 0;
    const paused = pausedUntil > nowMs;
    if (top && state.alarmsSound && !paused && nowMs >= nextSound && audioReady()) {
      alarmBurst(top.prio);
      nextSound = nowMs + (top.prio === 'high' ? 6000 : 12000);
    }
    // bandeau
    const a = els.alarm;
    if (paused) {
      const s = Math.ceil((pausedUntil - nowMs) / 1000);
      a.className = 'on paused';
      setText(a, '🔇 Alarmes en pause ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'));
    } else if (top) {
      const cur = alarms[Math.floor(nowMs / 2000) % alarms.length];
      a.className = 'on ' + cur.prio;
      setText(a, cur.text);
    } else { a.className = ''; setText(a, ''); }
  }
  function blink(nowMs) {
    const ph = Math.floor(nowMs / 500) % 2;
    if (ph === blinkPhase) return;
    blinkPhase = ph;
    for (const a of alarms) tiles[a.tile].root.classList.toggle('inv', ph === 1);
  }
  els.alarm.addEventListener('click', () => {
    const now = performance.now();
    if (pausedUntil > now) pausedUntil = 0;
    else if (alarms.length) pausedUntil = now + 120000;
    evalAlarmsTick(now);
  });

  /* ---------- Heure et date ---------- */
  let lastClock = 0;
  function clockTick(nowMs) {
    if (nowMs - lastClock < 500) return;
    lastClock = nowMs;
    const d = new Date(Date.now() + (state.clockOffset || 0));
    setText(els.time, d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));
    setText(els.date, d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
  }

  /* ---------- Boucle d'affichage ---------- */
  let lastAlarm = 0;
  function onBeat(b, now) {
    if (now - b.t > 0.3) return;
    const hrTile = tiles.hr;
    hrTile.heart.classList.add('beat');
    setTimeout(() => hrTile.heart.classList.remove('beat'), 120);
    if (prefs.beep && state.enabled.hr) pulseBeep(vals.cur.spo2);
  }
  function frame() {
    const nowMs = performance.now(), now = nowMs / 1000;
    ENG.stepValues(vals, nowMs);
    const off = state.jitter ? jit.update(nowMs) : null;
    waveCtx.rhythm = state.rhythm;
    waveCtx.hr = vals.cur.hr; waveCtx.spo2 = vals.cur.spo2; waveCtx.sys = vals.cur.sys; waveCtx.dia = vals.cur.dia; waveCtx.rr = vals.cur.rr;
    gen.schedule(now, waveCtx);
    if (state.enabled.ecg) traces.ecg.advance(now); else traces.ecg.t = null;
    if (state.enabled.pleth) traces.pleth.advance(now); else traces.pleth.t = null;
    if (state.enabled.resp) traces.resp.advance(now); else traces.resp.t = null;
    gen.takeBeats(now).forEach((b) => onBeat(b, now));
    renderNumbers(off);
    if (nowMs - lastAlarm > 250) { lastAlarm = nowMs; evalAlarmsTick(nowMs); }
    blink(nowMs);
    clockTick(nowMs);
    updateLinkDot(nowMs);
    requestAnimationFrame(frame);
  }

  /* ---------- Liaison ---------- */
  function pilotOnline(nowMs) { return lastPilotMsg > 0 && (nowMs - lastPilotMsg) < PILOT_TIMEOUT; }
  function updateLinkDot(nowMs) {
    let cls = '';
    if (linkStatus === 'open') cls = pilotOnline(nowMs) ? 'ok' : 'wait';
    else if (linkStatus === 'connecting') cls = 'wait';
    else cls = 'err';
    if (els.dot._c !== cls) { els.dot._c = cls; els.dot.className = cls; }
    const showWait = started && !pilotOnline(nowMs) && lastPilotMsg === 0;
    els.wait.classList.toggle('on', showWait);
  }
  function pilotSeen() { lastPilotMsg = performance.now(); }

  function sendCfg(patch) { if (link) link.send({ t: 'cfg', patch }); }
  function patchLocal(patch, send) {
    state = SC.applyPatch(state, patch);
    renderAll();
    saveSoon();
    if (send) sendCfg(patch);
  }

  function onMessage(m) {
    if (!m || typeof m !== 'object') return;
    if (m.from === 'pilot') pilotSeen();
    switch (m.t) {
      case 'who': { if (m.from === 'pilot' && link) link.send({ t: 'alive' }); break; }
      case 'state': {
        if (m.from !== 'pilot') return;
        const first = !synced;
        const incoming = SC.normalizeState(m.state);
        const params = incoming.params;
        incoming.params = state.params;
        state = incoming;
        synced = true;
        paramTargets(params, first || m.snap ? 0 : 1500);
        renderAll(); saveSoon();
        break;
      }
      case 'go': {
        if (m.from !== 'pilot') return;
        const p = SC.sanitizeParams(m.params);
        const dur = SC.clamp(Number(m.dur) || 0, 0, 120) * 1000;
        if (SC.RHYTHMS[m.rhythm]) state.rhythm = m.rhythm;
        const next = Object.assign({}, vals.target, p);
        paramTargets(next, dur);
        saveSoon();
        break;
      }
      case 'cfg': {
        if (!m.patch || typeof m.patch !== 'object') return;
        const patch = SC.clone(m.patch);
        delete patch.params; delete patch.rhythm;
        patchLocal(patch, false);
        break;
      }
      default: break;
    }
  }
  function connect() {
    if (link) link.close();
    link = LINK.createLink({
      room, role: 'scope', local: LOCAL, onMessage,
      onStatus: (s, detail) => {
        linkStatus = s;
        if (s === 'taken') {
          // Ce code est déjà utilisé par une autre tablette sur le service de mise en relation : on en prend un autre.
          setTimeout(() => { room = SC.genRoom(); SC.store.set('room', room); lastPilotMsg = 0; synced = false; setRoomUI(); connect(); UI.toast('Code déjà pris, nouveau code : ' + room); }, 0);
          return;
        }
        if (s === 'open') link.send({ t: 'hello' });
        $('#start-mode').textContent = LOCAL ? 'Mode essai : ouvrez la page Pilote dans un autre onglet de ce même navigateur.' : (s === 'error' ? 'Liaison indisponible : ' + detail : '');
      },
    });
  }
  setInterval(() => { if (link && linkStatus === 'open') link.send({ t: 'alive' }); }, 15000);

  /* ---------- Démarrage (geste requis pour le son, le plein écran, la veille) ---------- */
  let wakeLock = null;
  async function requestWake() {
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* refusé */ }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && started) requestWake(); });
  function fullscreen(on) {
    try {
      if (on) { const r = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen; if (r) { const pr = r.call(document.documentElement); const lock = () => { try { screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* non supporté */ } }; if (pr && pr.then) pr.then(lock, () => {}); else lock(); } }
      else { const x = document.exitFullscreen || document.webkitExitFullscreen; if (x && document.fullscreenElement) x.call(document); }
    } catch (e) { /* refusé */ }
  }
  function start() {
    if (started) return;
    started = true;
    startAudio(); requestWake(); fullscreen(true);
    $('#start').remove();
  }
  $('#start').addEventListener('click', start);
  $('#start').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') start(); });

  /* ---------- Réglages du scope ---------- */
  function openSettings() {
    startAudio();
    const s = UI.sheet('Réglages du scope', { wide: true });
    const body = s.body;
    const statusTxt = { open: 'Liaison établie', connecting: 'Connexion en cours…', closed: 'Liaison perdue, nouvelle tentative…', error: 'Liaison indisponible' };

    const codeEl = h('div', { style: 'font-size:44px;font-weight:800;letter-spacing:.2em;text-align:center;margin:8px 0' }, room);
    body.append(
      h('h3', { class: 'sec-title', text: 'Code de la salle' }),
      codeEl,
      h('p', { class: 'muted', style: 'text-align:center;margin:0', text: (LOCAL ? 'Mode essai (même navigateur). ' : '') + (statusTxt[linkStatus] || '') + (pilotOnline(performance.now()) ? ' · donneur d’ordre connecté' : ' · donneur d’ordre absent') }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', type: 'button', text: 'Nouveau code', onclick: () => {
          room = SC.genRoom(); SC.store.set('room', room); codeEl.textContent = room;
          lastPilotMsg = 0; synced = false; setRoomUI(); connect();
          UI.toast('Nouveau code : ' + room);
        } }),
        h('button', { class: 'btn ghost', type: 'button', text: 'Plein écran', onclick: () => fullscreen(!document.fullscreenElement) })),

      h('h3', { class: 'sec-title', text: 'Habillage' }),
      UI.skinPicker(() => state, (p) => patchLocal(p, true)),

      h('h3', { class: 'sec-title', text: 'Son' }),
      h('label', { class: 'lbl', text: 'Volume' }),
      h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(prefs.volume), style: 'width:100%;accent-color:var(--teal);height:34px', oninput: (e) => {
        prefs.volume = Number(e.target.value); if (master) master.gain.value = prefs.volume; savePrefs();
      } }),
      UI.toggleRow('Bip à chaque battement', prefs.beep, (v) => { prefs.beep = v; savePrefs(); }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', type: 'button', text: 'Tester le bip', onclick: () => { startAudio(); setTimeout(() => pulseBeep(98), 80); } }),
        h('button', { class: 'btn ghost', type: 'button', text: 'Tester l’alarme', onclick: () => { startAudio(); setTimeout(() => alarmBurst('med'), 80); } })),

      h('h3', { class: 'sec-title', text: 'Seuils d’alarme' }),
      UI.limitsEditor(() => state, (p) => patchLocal(p, true)),

      h('h3', { class: 'sec-title', text: 'Affichage' }),
      UI.displayEditor(() => state, (p) => patchLocal(p, true)),

      h('div', { class: 'btn-row', style: 'margin-top:22px' },
        h('a', { class: 'btn ghost', href: 'index.html', text: 'Page d’accueil' }),
        h('button', { class: 'btn', type: 'button', text: 'Fermer', onclick: s.close })));
  }
  $('#gear').addEventListener('click', openSettings);

  /* ---------- Lancement ---------- */
  function setRoomUI() {
    const a = $('#start-code'); if (a) a.textContent = room;
    $('#wait-code').textContent = room;
  }
  setRoomUI();
  renderAll();
  paramTargets(state.params, 0);
  if (LOCAL) $('#start-mode').textContent = 'Mode essai : ouvrez la page Pilote dans un autre onglet de ce même navigateur.';
  connect();
  requestAnimationFrame(frame);

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__scope = { get state() { return state; }, vals, get alarms() { return alarms; }, traces };
})();
