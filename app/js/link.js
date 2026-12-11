/* Liaison donneur d'ordre ⇄ scope.
   - Mode normal : WebSocket via Azure Web PubSub (le jeton est fourni par /api/negotiate).
   - Mode essai (?local=1) : BroadcastChannel, deux onglets du même appareil, sans Azure ni internet. */
(function (root) {
  'use strict';

  function createLink(opts) {
    const room = String(opts.room);
    const role = opts.role === 'pilot' ? 'pilot' : 'scope';
    const id = Math.random().toString(36).slice(2, 10);
    const onMessage = opts.onMessage || function () {};
    const onStatus = opts.onStatus || function () {};
    let closed = false;
    let ws = null;
    let bc = null;
    let retry = 0;
    let retryTimer = null;
    let connectedAt = 0;

    function status(s, detail) { try { onStatus(s, detail || ''); } catch (e) { /* l'appelant gère */ } }

    function deliver(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.id === id) return;
      try { onMessage(msg); } catch (e) { console.error(e); }
    }

    /* ----- Mode essai ----- */
    if (opts.local) {
      bc = new BroadcastChannel('scope-sim-' + room);
      bc.onmessage = (ev) => deliver(ev.data);
      setTimeout(() => status('open'), 0);
      return {
        id, local: true,
        send(msg) { bc.postMessage(Object.assign({}, msg, { id, from: role })); return true; },
        reconnect() {},
        close() { closed = true; bc.close(); },
      };
    }

    /* ----- Azure Web PubSub ----- */
    async function connect() {
      if (closed) return;
      status('connecting');
      let info;
      try {
        const r = await fetch('/api/negotiate?room=' + encodeURIComponent(room) + '&role=' + role, { cache: 'no-store' });
        if (!r.ok) {
          let msg = 'Erreur ' + r.status;
          try { const j = await r.json(); if (j && j.error) msg = j.error; } catch (e) { /* pas de JSON */ }
          throw new Error(msg);
        }
        info = await r.json();
      } catch (e) {
        status('error', e.message || String(e));
        scheduleRetry();
        return;
      }
      if (closed) return;
      let sock;
      try { sock = new WebSocket(info.url, 'json.webpubsub.azure.v1'); }
      catch (e) { status('error', 'WebSocket impossible'); scheduleRetry(); return; }
      ws = sock;
      sock.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.type === 'system' && m.event === 'connected') {
          retry = 0; connectedAt = Date.now();
          status('open');
        } else if (m.type === 'message' && m.data && typeof m.data === 'object') {
          deliver(m.data);
        }
      };
      sock.onclose = () => {
        if (ws === sock) ws = null;
        if (closed) return;
        status('closed');
        scheduleRetry();
      };
      sock.onerror = () => { /* onclose suit */ };
    }

    function scheduleRetry() {
      if (closed || retryTimer) return;
      const wait = Math.min(15000, 1000 * Math.pow(2, retry++));
      retryTimer = setTimeout(() => { retryTimer = null; connect(); }, wait);
    }

    function reconnectNow() {
      if (closed) return;
      if (ws && ws.readyState <= 1) return;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      retry = 0;
      connect();
    }
    root.addEventListener('online', reconnectNow);
    root.document.addEventListener('visibilitychange', () => { if (!root.document.hidden) reconnectNow(); });

    connect();

    return {
      id, local: false,
      send(msg) {
        if (!ws || ws.readyState !== 1) return false;
        try {
          ws.send(JSON.stringify({
            type: 'sendToGroup', group: 'room-' + room, dataType: 'json', noEcho: true,
            data: Object.assign({}, msg, { id, from: role }),
          }));
          return true;
        } catch (e) { return false; }
      },
      reconnect: reconnectNow,
      close() {
        closed = true;
        if (retryTimer) clearTimeout(retryTimer);
        if (ws) try { ws.close(); } catch (e) { /* déjà fermé */ }
      },
    };
  }

  root.LINK = { createLink };
})(typeof self !== 'undefined' ? self : this);
