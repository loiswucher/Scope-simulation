/* Liaison donneur d'ordre ⇄ scope.
   - Azure Web PubSub : WebSocket (le jeton est fourni par /api/negotiate).
   - Liaison directe (WebRTC via PeerJS) : sans serveur à vous, utilisée quand le site n'a pas d'API (GitHub Pages).
   - Mode essai (?local=1) : BroadcastChannel, deux onglets du même navigateur, sans internet. */
(function (root) {
  'use strict';

  const PEER_PREFIX = 'scopesim-v1-';
  let probePromise = null;

  /* Azure si le site fournit /api/negotiate, liaison directe sinon. */
  function resolveTransport() {
    const cfg = root.SCOPE_CONFIG || {};
    if (cfg.transport === 'azure' || cfg.transport === 'p2p') return Promise.resolve(cfg.transport);
    if (!probePromise) {
      probePromise = fetch('api/negotiate?room=0000&role=probe', { cache: 'no-store' })
        .then((r) => ((r.status === 404 || r.status === 405) && typeof root.Peer === 'function' ? 'p2p' : 'azure'))
        .catch(() => 'azure');
    }
    return probePromise;
  }

  function createLink(opts) {
    const room = String(opts.room);
    const role = opts.role === 'pilot' ? 'pilot' : 'scope';
    const id = Math.random().toString(36).slice(2, 10);
    const onMessage = opts.onMessage || function () {};
    const onStatus = opts.onStatus || function () {};
    let closed = false;

    function status(s, detail) { try { onStatus(s, detail || ''); } catch (e) { /* l'appelant gère */ } }

    function deliver(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.id === id) return;
      try { onMessage(msg); } catch (e) { console.error(e); }
    }

    /* ----- Mode essai ----- */
    if (opts.local) {
      const bc = new BroadcastChannel('scope-sim-' + room);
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
    function startAzure() {
      let ws = null;
      let retry = 0;
      let retryTimer = null;

      async function connect() {
        if (closed) return;
        status('connecting');
        let info;
        try {
          const r = await fetch('api/negotiate?room=' + encodeURIComponent(room) + '&role=' + role, { cache: 'no-store' });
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
            retry = 0;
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

      connect();
      return {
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
        reconnect() {
          if (closed) return;
          if (ws && ws.readyState <= 1) return;
          if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
          retry = 0;
          connect();
        },
        close() {
          if (retryTimer) clearTimeout(retryTimer);
          if (ws) try { ws.close(); } catch (e) { /* déjà fermé */ }
        },
      };
    }

    /* ----- Liaison directe (PeerJS / WebRTC) -----
       La tablette s'enregistre sous l'identifiant « scopesim-v1-NNNN » ; le téléphone s'y connecte.
       Les messages ne passent pas par un serveur : seule la mise en relation en a besoin. */
    function startP2P() {
      const cfg = (root.SCOPE_CONFIG && root.SCOPE_CONFIG.peer) || {};
      const peerId = PEER_PREFIX + room;
      let peer = null;
      let conns = [];          // tablette : téléphones connectés ; téléphone : au plus une liaison
      let retry = 0;
      let retryTimer = null;
      let takenTries = 0;
      let live = true;
      let lastDetail = '';

      function scheduleRetry(fn, minMs) {
        if (closed || !live || retryTimer) return;
        const wait = Math.max(minMs || 0, Math.min(15000, 1000 * Math.pow(2, retry++)));
        retryTimer = setTimeout(() => { retryTimer = null; fn(); }, wait);
      }

      function destroyPeer() {
        const p = peer; peer = null; conns = [];
        if (p) try { p.destroy(); } catch (e) { /* déjà détruit */ }
      }

      function newPeer(withId) {
        const o = Object.assign({ debug: 0 }, cfg);
        return withId ? new root.Peer(withId, o) : new root.Peer(o);
      }

      function dataHandler(conn) {
        return (data) => {
          if (!data || typeof data !== 'object') return;
          if (role === 'scope') {
            // Plusieurs téléphones éventuels : on se comporte comme un groupe (relais vers les autres).
            conns.forEach((c) => { if (c !== conn && c.open) try { c.send(data); } catch (e) { /* ignoré */ } });
          }
          deliver(data);
        };
      }

      /* --- Côté tablette --- */
      function startScope() {
        destroyPeer();
        status('connecting');
        let p;
        try { p = newPeer(peerId); } catch (e) { status('error', 'Liaison directe impossible'); scheduleRetry(startScope); return; }
        peer = p;
        p.on('open', () => { retry = 0; takenTries = 0; status('open'); });
        p.on('connection', (conn) => {
          conn.on('open', () => {
            conns.push(conn);
            status('open'); // la tablette envoie alors « hello » : le pilote répond avec l'état
          });
          conn.on('data', dataHandler(conn));
          const drop = () => { conns = conns.filter((c) => c !== conn); };
          conn.on('close', drop);
          conn.on('error', drop);
        });
        p.on('disconnected', () => { if (peer === p && !closed) { try { p.reconnect(); } catch (e) { /* recréé plus bas */ } } });
        p.on('close', () => { if (peer === p && !closed) { status('closed'); scheduleRetry(startScope); } });
        p.on('error', (err) => {
          if (peer !== p || closed) return;
          if (err && err.type === 'unavailable-id') {
            // Identifiant encore tenu par une ancienne session (rechargement) : on réessaie, puis on change de code.
            takenTries += 1;
            if (takenTries > 3) { status('taken'); return; }
            destroyPeer();
            retryTimer = setTimeout(() => { retryTimer = null; startScope(); }, 3500);
            return;
          }
          status('error', (err && err.type === 'network') ? 'Service de mise en relation injoignable' : ('Liaison directe : ' + ((err && err.type) || 'erreur')));
          if (err && ['network', 'server-error', 'socket-error', 'socket-closed'].indexOf(err.type) >= 0) { destroyPeer(); scheduleRetry(startScope); }
        });
      }

      /* --- Côté téléphone --- */
      function startPilot() {
        destroyPeer();
        status('connecting', lastDetail);
        let p;
        try { p = newPeer(null); } catch (e) { status('error', 'Liaison directe impossible'); scheduleRetry(startPilot); return; }
        peer = p;
        const fail = (s, detail, again) => { if (peer !== p || closed) return; lastDetail = s === 'connecting' ? (detail || '') : ''; status(s, detail); destroyPeer(); scheduleRetry(startPilot, again); };
        p.on('open', () => {
          const conn = p.connect(peerId, { reliable: true, serialization: 'json' });
          let opened = false;
          conn.on('open', () => { opened = true; retry = 0; lastDetail = ''; conns = [conn]; status('open'); });
          conn.on('data', dataHandler(conn));
          conn.on('close', () => { if (opened) fail('closed', ''); });
          conn.on('error', () => { if (!opened) fail('connecting', 'Tablette introuvable'); });
          // Si la tablette n'a pas répondu au bout de 15 s (réseau qui bloque la liaison directe), on le dit.
          setTimeout(() => { if (!opened && peer === p && !closed) fail('connecting', 'Tablette injoignable (code incorrect, tablette éteinte ou réseau qui bloque la liaison directe)'); }, 15000);
        });
        p.on('disconnected', () => { if (peer === p && !closed && conns.length === 0) { try { p.reconnect(); } catch (e) { /* recréé plus bas */ } } });
        p.on('error', (err) => {
          if (peer !== p || closed) return;
          if (err && err.type === 'peer-unavailable') fail('connecting', 'Tablette introuvable : vérifiez le code', 3000);
          else fail('error', (err && err.type === 'network') ? 'Service de mise en relation injoignable' : ('Liaison directe : ' + ((err && err.type) || 'erreur')));
        });
      }

      if (role === 'scope') startScope(); else startPilot();

      return {
        send(msg) {
          const data = Object.assign({}, msg, { id, from: role });
          let sent = false;
          conns.forEach((c) => { if (c.open) { try { c.send(data); sent = true; } catch (e) { /* ignoré */ } } });
          return sent;
        },
        reconnect() {
          if (closed) return;
          if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
          const ok = conns.some((c) => c.open) || (role === 'scope' && peer && !peer.destroyed && !peer.disconnected);
          if (ok) return;
          retry = 0;
          if (role === 'scope') startScope(); else startPilot();
        },
        close() { live = false; if (retryTimer) clearTimeout(retryTimer); destroyPeer(); },
      };
    }

    /* ----- Choix du transport ----- */
    let impl = null;
    status('connecting');
    resolveTransport().then((t) => {
      if (closed) return;
      impl = t === 'p2p' ? startP2P() : startAzure();
    });

    function reconnectNow() { if (impl && !closed) impl.reconnect(); }
    const onOnline = () => reconnectNow();
    const onVisible = () => { if (!root.document.hidden) reconnectNow(); };
    root.addEventListener('online', onOnline);
    root.document.addEventListener('visibilitychange', onVisible);

    return {
      id, local: false,
      send(msg) { return impl ? impl.send(msg) : false; },
      reconnect: reconnectNow,
      close() {
        closed = true;
        root.removeEventListener('online', onOnline);
        root.document.removeEventListener('visibilitychange', onVisible);
        if (impl) impl.close();
      },
    };
  }

  root.LINK = { createLink };
})(typeof self !== 'undefined' ? self : this);
