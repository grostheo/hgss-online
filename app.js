// HGSS Online — client
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const EJS_CDN = 'https://cdn.emulatorjs.org/stable/data/';
  const params = new URLSearchParams(location.search);
  // Sur GitHub Pages (pas de serveur), les joueurs se connectent directement entre eux (P2P).
  const MODE = (location.hostname.endsWith('github.io') || params.has('p2p')) ? 'p2p' : 'ws';
  const CORE = params.get('core') || 'melonds'; // ?core=desmume pour essayer l'autre cœur
  const FX_TILE = 0x10000;

  /* ---------- ROM gardée dans le navigateur (IndexedDB) ---------- */
  const romDB = {
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('hgss-online', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    },
    async get() {
      const db = await this.open();
      return new Promise((res) => {
        const q = db.transaction('files').objectStore('files').get('rom');
        q.onsuccess = () => res(q.result || null);
        q.onerror = () => res(null);
      });
    },
    async put(file) {
      const db = await this.open();
      return new Promise((res, rej) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put({ name: file.name, blob: file }, 'rom');
        tx.oncomplete = res; tx.onerror = () => rej(tx.error);
      });
    },
  };

  async function readHeader(blob) {
    const h = new Uint8Array(await blob.slice(0, 0x20).arrayBuffer());
    const code = String.fromCharCode(...h.slice(12, 16));
    const title = String.fromCharCode(...h.slice(0, 12)).replace(/\0+$/, '');
    return { bytes: h, code, title };
  }
  const isHGSS = (code) => /^IP[KG]/.test(code);

  /* ---------- Lobby ---------- */
  let rom = null; // { file, header }
  $('name').value = localStorage.getItem('hgss.name') || '';
  if (MODE === 'p2p') {
    $('pwLabel').firstChild.textContent = 'Code du monde ';
    $('pwHint').textContent = '(le même pour vous deux, ex. : johto)';
    $('password').type = 'text';
    $('password').value = localStorage.getItem('hgss.code') || '';
  }

  async function setRom(file, save) {
    const header = await readHeader(file);
    if (!isHGSS(header.code)) {
      $('romStatus').textContent = `⚠️ "${header.title}" (${header.code}) n'est pas HeartGold/SoulSilver.`;
      rom = null;
    } else {
      rom = { file, header };
      const v = header.code[2] === 'K' ? 'HeartGold' : 'SoulSilver';
      $('romStatus').textContent = `✅ ${v} prête (${header.code}) — ${file.name}`;
      if (save) await romDB.put(file).catch(() => {});
    }
    updatePlay();
  }
  function updatePlay() { $('play').disabled = !(rom && $('name').value.trim()); }
  $('name').addEventListener('input', updatePlay);
  $('romFile').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) setRom(f, true); });
  romDB.get().then((r) => { if (r) setRom(new File([r.blob], r.name), false); }).catch(() => {});

  $('play').addEventListener('click', () => {
    const name = $('name').value.trim().slice(0, 12);
    localStorage.setItem('hgss.name', name);
    $('lobby').hidden = true;
    $('gameView').hidden = false;
    document.body.style.display = 'block';
    if (MODE === 'p2p') localStorage.setItem('hgss.code', $('password').value);
    net.connect(name, $('password').value);
    bootEmulator();
  });

  /* ---------- Réseau ---------- */
  const others = new Map(); // id -> { name, color, state, disp, step, stepAt, movingUntil }
  const wsNet = {
    ws: null, id: null, status: 'déconnecté', name: '', password: '',
    connect(name, password) {
      this.name = name; this.password = password;
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws = ws; this.status = 'connexion…';
      ws.onopen = () => { this.status = 'connecté'; ws.send(JSON.stringify({ t: 'hello', name, password })); };
      ws.onmessage = (e) => this.onMessage(JSON.parse(e.data));
      ws.onclose = () => {
        this.status = 'déconnecté — reconnexion…'; others.clear(); renderList();
        if (!this.fatal) setTimeout(() => this.connect(this.name, this.password), 3000);
      };
    },
    onMessage(m) {
      if (m.t === 'welcome') { this.id = m.id; this.color = m.color; m.players.forEach(addOther); }
      else if (m.t === 'join') addOther(m.player);
      else if (m.t === 'leave') others.delete(m.id);
      else if (m.t === 'state') { const o = others.get(m.id); if (o) setOtherState(o, m.state); }
      else if (m.t === 'error') { this.fatal = true; alert(m.message); location.reload(); }
      renderList();
    },
    send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); },
  };

  /* P2P : le premier arrivé « héberge » le monde (id PeerJS fixe), les autres s'y connectent.
     Si l'hôte part, quelqu'un d'autre reprend le rôle automatiquement. */
  const COLORS = ['#e8453c', '#3c7be8', '#3cb84a', '#e8a23c', '#a23ce8', '#e83ca2'];
  const colorFor = (id) => { let h = 7; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const cleanName = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 12) : 'Dresseur');
  const int = (v) => (Number.isFinite(v) ? Math.trunc(v) : 0);
  const cleanState = (s) => {
    if (!s || typeof s !== 'object') return null;
    if (s.hidden) return { hidden: true };
    return { mapId: int(s.mapId), x: int(s.x), y: int(s.y), z: int(s.z), px: int(s.px), py: int(s.py), pz: int(s.pz),
      facing: int(s.facing) & 3, moving: !!s.moving };
  };
  function upsert(id, name, state) {
    let o = others.get(id);
    if (!o) { addOther({ id, name: cleanName(name), color: colorFor(id) }); o = others.get(id); }
    o.name = cleanName(name);
    const st = cleanState(state);
    if (st) setOtherState(o, st);
  }
  const p2pNet = {
    peer: null, status: 'connexion…', name: '', color: '#fff', room: 'johto', isHost: false, myId: null,
    guests: new Map(), hostConn: null, last: null, gen: 0,
    connect(name, code) {
      this.name = name;
      this.room = String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'johto';
      this.tryHost();
    },
    opts() {
      const o = { debug: 0 };
      if (params.get('peerhost')) Object.assign(o, { host: params.get('peerhost'), port: Number(params.get('peerport') || 9000), path: '/', secure: false });
      return o;
    },
    hostId() { return 'hgss-online-' + this.room + '-hote'; },
    reset() {
      this.gen++;
      try { this.peer && this.peer.destroy(); } catch (e) {}
      this.peer = null; this.isHost = false; this.hostConn = null; this.guests.clear();
      others.clear(); renderList();
    },
    tryHost() {
      this.reset();
      const gen = this.gen, peer = new Peer(this.hostId(), this.opts());
      this.peer = peer; this.status = 'connexion…';
      peer.on('open', (id) => {
        if (gen !== this.gen) return;
        this.isHost = true; this.myId = id; this.color = colorFor(id);
        this.status = 'connecté — tu héberges le monde';
      });
      peer.on('connection', (conn) => this.onGuest(conn));
      peer.on('error', (err) => {
        if (gen !== this.gen) return;
        if (err.type === 'unavailable-id') this.joinAsGuest();
        else { this.status = 'problème réseau (' + err.type + ') — nouvel essai…'; setTimeout(() => gen === this.gen && this.tryHost(), 3000); }
      });
      peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
    },
    onGuest(conn) {
      conn.on('open', () => {
        this.guests.set(conn.peer, conn);
        // le nouveau reçoit tout le monde (moi compris)
        if (this.last) conn.send({ t: 'p', id: this.myId, name: this.name, state: this.last });
        for (const [gid, g] of this.guests) if (gid !== conn.peer && g.lastState) conn.send({ t: 'p', id: gid, name: g.pname, state: g.lastState });
      });
      conn.on('data', (m) => {
        if (!m || m.t !== 'state') return;
        conn.pname = cleanName(m.name); conn.lastState = cleanState(m.s);
        upsert(conn.peer, conn.pname, conn.lastState); renderList();
        const relay = { t: 'p', id: conn.peer, name: conn.pname, state: conn.lastState };
        for (const [gid, g] of this.guests) if (gid !== conn.peer && g.open) g.send(relay);
      });
      conn.on('close', () => {
        this.guests.delete(conn.peer); others.delete(conn.peer); renderList();
        for (const g of this.guests.values()) if (g.open) g.send({ t: 'leave', id: conn.peer });
      });
    },
    joinAsGuest() {
      this.reset();
      const gen = this.gen, peer = new Peer(this.opts());
      this.peer = peer;
      const lost = () => {
        if (gen !== this.gen) return;
        this.gen++;
        const g2 = this.gen;
        this.status = 'l\'hôte est parti — reprise…';
        setTimeout(() => { if (this.gen === g2) this.tryHost(); }, 300 + Math.random() * 1500);
      };
      peer.on('open', (id) => {
        if (gen !== this.gen) return;
        this.myId = id; this.color = colorFor(id);
        const conn = peer.connect(this.hostId());
        this.hostConn = conn;
        conn.on('open', () => { this.status = 'connecté'; if (this.last) this.send(this.last); });
        conn.on('data', (m) => {
          if (!m) return;
          if (m.t === 'p' && m.id !== this.myId) { upsert(String(m.id), m.name, m.state); renderList(); }
          else if (m.t === 'leave') { others.delete(String(m.id)); renderList(); }
        });
        conn.on('close', lost);
        setTimeout(() => { if (gen === this.gen && !conn.open) lost(); }, 10000);
      });
      peer.on('error', (err) => { if (gen === this.gen) { if (err.type === 'peer-unavailable') lost(); else this.status = 'problème réseau (' + err.type + ')'; } });
    },
    send(payload) {
      const st = cleanState(payload);
      this.last = st;
      if (this.isHost) {
        const msg = { t: 'p', id: this.myId, name: this.name, state: st };
        for (const g of this.guests.values()) if (g.open) g.send(msg);
      } else if (this.hostConn && this.hostConn.open) {
        this.hostConn.send({ t: 'state', name: this.name, s: st });
      }
    },
  };
  const net = MODE === 'p2p' ? p2pNet : wsNet;
  function addOther(p) {
    const o = { name: p.name, color: p.color, state: null, disp: null, step: 0, stepAt: 0, movingUntil: 0 };
    others.set(p.id, o);
    if (p.state) setOtherState(o, p.state);
  }
  function setOtherState(o, s) {
    const prev = o.state;
    o.state = s;
    if (s.hidden) return;
    // téléportation si changement de carte ou gros saut, sinon on glisse
    if (!o.disp || !prev || prev.hidden || prev.mapId !== s.mapId ||
        Math.abs(o.disp.px - s.px) > 3 * FX_TILE || Math.abs(o.disp.pz - s.pz) > 3 * FX_TILE) {
      o.disp = { px: s.px, py: s.py, pz: s.pz };
    }
  }

  /* ---------- Émulateur ---------- */
  let mem = null, gameStarted = false;
  function bootEmulator() {
    Object.assign(window, {
      EJS_player: '#game',
      EJS_core: CORE,
      EJS_gameUrl: rom.file,
      EJS_gameName: 'hgss-online',
      EJS_pathtodata: EJS_CDN,
      EJS_startOnLoaded: true,
      EJS_color: '#f2c14e',
      EJS_onGameStart: () => {
        gameStarted = true;
        const getHeap = () => {
          const gm = window.EJS_emulator && window.EJS_emulator.gameManager;
          return gm && gm.Module && gm.Module.HEAPU8;
        };
        mem = new HGSSMemory(getHeap, rom.header.bytes);
      },
    });
    const s = document.createElement('script');
    s.src = EJS_CDN + 'loader.js';
    document.body.appendChild(s);
    requestAnimationFrame(loop);
  }

  /* ---------- Réglages d'affichage ---------- */
  const DEFAULTS = { tile: 16, tileY: 1, ax: 128, ay: 100, ghost: false };
  const calib = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('hgss.calib') || '{}'));
  const sliders = { cTile: 'tile', cTileY: 'tileY', cAX: 'ax', cAY: 'ay' };
  function syncCalibUI() {
    for (const [id, key] of Object.entries(sliders)) {
      $(id).value = calib[key]; $(id).nextElementSibling.textContent = calib[key];
    }
    $('cGhost').checked = calib.ghost;
  }
  for (const [id, key] of Object.entries(sliders)) {
    $(id).addEventListener('input', (e) => { calib[key] = Number(e.target.value); saveCalib(); });
  }
  $('cGhost').addEventListener('change', (e) => { calib.ghost = e.target.checked; saveCalib(); });
  $('cReset').addEventListener('click', () => { Object.assign(calib, DEFAULTS); saveCalib(); });
  function saveCalib() { localStorage.setItem('hgss.calib', JSON.stringify(calib)); syncCalibUI(); }
  syncCalibUI();

  /* ---------- Boucle principale ---------- */
  const overlay = $('overlay');
  const ctx = overlay.getContext('2d');
  let me = null, lastSent = '', lastSendAt = 0, lastPx = null, meMovingUntil = 0;
  let frames = 0, fps = 0, fpsAt = performance.now();

  function loop(now) {
    requestAnimationFrame(loop);
    frames++;
    if (now - fpsAt > 1000) { fps = frames; frames = 0; fpsAt = now; }

    if (mem) {
      me = mem.read();
      if (me) {
        if (lastPx && (lastPx.px !== me.px || lastPx.pz !== me.pz || lastPx.py !== me.py)) meMovingUntil = now + 150;
        lastPx = { px: me.px, py: me.py, pz: me.pz };
        me.moving = now < meMovingUntil;
      }
      const payload = me ? { t: 'state', ...me } : { t: 'state', hidden: true };
      delete payload.sprite;
      const key = JSON.stringify(payload);
      if (key !== lastSent && now - lastSendAt > 50) { net.send(payload); lastSent = key; lastSendAt = now; }
      // petit battement de cœur pour les nouveaux arrivants
      if (now - lastSendAt > 2000) { net.send(payload); lastSendAt = now; }
    }

    draw(now);
    if (Math.floor(now / 250) !== Math.floor((now - 17) / 250)) updateDebug();
  }

  function screenRect() {
    const canvas = document.querySelector('#game canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    // L'image DS (256 x 384, écran du haut + écran du bas) est centrée dans le canvas.
    const scale = Math.min(r.width / 256, r.height / 384);
    return { canvasRect: r, scale, left: r.left + (r.width - 256 * scale) / 2, top: r.top + (r.height - 384 * scale) / 2 };
  }

  function visibleTogether(a, b) {
    if (a.mapId === b.mapId) return true;
    // Dehors, Johto est une grande grille : deux zones voisines ont des coordonnées communes.
    const outdoor = (p) => p.x >= 32 || p.z >= 32;
    return outdoor(a) && outdoor(b) &&
      Math.abs(a.x - b.x) <= 20 && Math.abs(a.z - b.z) <= 20;
  }

  function draw(now) {
    const dpr = window.devicePixelRatio || 1;
    const sr = screenRect();
    if (!sr) { ctx.clearRect(0, 0, overlay.width, overlay.height); return; }
    const r = sr.canvasRect;
    if (overlay.style.left !== r.left + 'px' || overlay.width !== Math.round(r.width * dpr) ||
        overlay.height !== Math.round(r.height * dpr) || overlay.style.top !== r.top + 'px') {
      Object.assign(overlay.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      overlay.width = Math.round(r.width * dpr); overlay.height = Math.round(r.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    if (!me) return;

    const s = sr.scale;
    const ox = sr.left - r.left, oy = sr.top - r.top;
    // limiter le dessin à l'écran du haut
    ctx.save();
    ctx.beginPath(); ctx.rect(ox, oy, 256 * s, 192 * s); ctx.clip();

    const unit = (calib.tile / 16) * s; // 1 unité du monde (1/16 de case) en px écran
    const project = (p) => ({
      x: ox + (calib.ax + (p.px - me.px) / 4096 * (calib.tile / 16)) * s,
      y: oy + (calib.ay + ((p.pz - me.pz) / 4096 * calib.tileY - (p.py - me.py) / 4096) * (calib.tile / 16)) * s,
    });

    const list = [];
    for (const o of others.values()) {
      const st = o.state;
      if (!st || st.hidden || !o.disp || !visibleTogether(me, st)) continue;
      // glissement doux vers la dernière position reçue
      const k = 0.35;
      const before = o.disp.px + o.disp.pz;
      o.disp.px += (st.px - o.disp.px) * k; o.disp.py += (st.py - o.disp.py) * k; o.disp.pz += (st.pz - o.disp.pz) * k;
      const moving = st.moving || Math.abs(before - (o.disp.px + o.disp.pz)) > 200;
      if (moving && now - o.stepAt > 130) { o.step ^= 1; o.stepAt = now; }
      list.push({ p: project(o.disp), o, moving, facing: st.facing });
    }
    if (calib.ghost) {
      list.push({ p: project(me), o: { name: net.name + ' (test)', color: 'rgba(255,255,255,0.6)', step: Math.floor(now / 130) % 2 },
        moving: me.moving, facing: me.facing, ghost: true });
    }
    list.sort((a, b) => a.p.y - b.p.y); // celui du bas passe devant
    for (const { p, o, moving, facing, ghost } of list) {
      ctx.globalAlpha = ghost ? 0.55 : 1;
      TrainerSprite.drawTrainer(ctx, p.x, p.y, unit, ghost ? '#ffffff' : o.color, facing, o.step, moving);
      ctx.globalAlpha = 1;
      TrainerSprite.drawNameTag(ctx, p.x, p.y, unit, o.name, ghost ? '#fff' : o.color);
    }
    ctx.restore();
  }

  /* ---------- Panneau latéral ---------- */
  function renderList() {
    const ul = $('playerList');
    ul.innerHTML = '';
    const add = (name, color, where) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="dot" style="background:${color}"></span><span></span><span class="where"></span>`;
      li.children[1].textContent = name; li.children[2].textContent = where;
      ul.appendChild(li);
    };
    add(net.name + ' (toi)', net.color || '#fff', me ? `carte ${me.mapId}` : '—');
    for (const o of others.values()) {
      const st = o.state;
      let where = 'en attente…';
      if (st && st.hidden) where = 'combat / menu';
      else if (st && me) where = visibleTogether(me, st) ? '👀 à côté de toi' : `carte ${st.mapId}`;
      else if (st) where = `carte ${st.mapId}`;
      add(o.name, o.color, where);
    }
  }

  function hex(n) { return n == null || n < 0 ? '—' : '0x' + n.toString(16).toUpperCase().padStart(8, '0'); }
  function updateDebug() {
    renderList();
    const dirs = ['haut', 'bas', 'gauche', 'droite'];
    const lines = [
      `Connexion : ${net.status}`,
      `Cœur : ${CORE}  |  ${fps} img/s`,
      `Jeu lancé : ${gameStarted ? 'oui' : 'non'}`,
    ];
    if (mem) {
      lines.push(`RAM DS trouvée : ${mem.ramBase >= 0 ? 'oui' : 'non'}${mem.candidates ? ` (${mem.candidates.length} en-tête·s)` : ''}`);
      lines.push(`Objet joueur : ${hex(mem.playerAddress())}`);
    }
    if (me) {
      lines.push(`Carte : ${me.mapId}`, `Case : X ${me.x}  Z ${me.z}  (hauteur ${me.y})`,
        `Direction : ${dirs[me.facing] || me.facing}${me.moving ? '  · en mouvement' : ''}`);
    } else if (gameStarted) {
      lines.push('Joueur introuvable : normal pendant l\'intro,', 'un combat ou un menu plein écran.');
    }
    $('debugText').textContent = lines.join('\n');
  }
})();
