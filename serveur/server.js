// Serveur HGSS Online : sert le site et relaie les positions entre joueurs.
// Lancement : npm start   (variables : PORT=8080, ROOM_PASSWORD=motdepasse)
// La ROM ne passe JAMAIS par ici : chacun la charge depuis son propre PC.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8080;
const PASSWORD = process.env.ROOM_PASSWORD || '';
const PUBLIC = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.normalize(path.join(PUBLIC, url === '/' ? 'index.html' : url));
  if (!file.startsWith(PUBLIC) || file.startsWith(__dirname) || file.includes(`${path.sep}.git`)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const COLORS = ['#e8453c', '#3c7be8', '#3cb84a', '#e8a23c', '#a23ce8', '#e83ca2'];
let nextId = 1;
const players = new Map(); // id -> { ws, name, color, state }

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(msg, exceptId) {
  const data = JSON.stringify(msg);
  for (const [id, p] of players) if (id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
}
function publicInfo(id, p) { return { id, name: p.name, color: p.color, state: p.state }; }

const num = (v) => (Number.isFinite(v) ? Math.trunc(v) : 0);

wss.on('connection', (ws) => {
  let id = null;
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'hello' && id === null) {
      if (PASSWORD && msg.password !== PASSWORD) {
        send(ws, { t: 'error', message: 'Mot de passe incorrect' });
        return ws.close();
      }
      id = nextId++;
      const name = String(msg.name || 'Dresseur').slice(0, 12);
      const color = COLORS[(id - 1) % COLORS.length];
      players.set(id, { ws, name, color, state: null });
      send(ws, { t: 'welcome', id, color,
        players: [...players].filter(([pid]) => pid !== id).map(([pid, p]) => publicInfo(pid, p)) });
      broadcast({ t: 'join', player: publicInfo(id, players.get(id)) }, id);
      console.log(`+ ${name} (#${id}) — ${players.size} joueur(s)`);
      return;
    }
    if (id === null) return;
    const p = players.get(id);

    if (msg.t === 'state') {
      if (msg.hidden) p.state = { hidden: true };
      else p.state = {
        mapId: num(msg.mapId), x: num(msg.x), y: num(msg.y), z: num(msg.z),
        px: num(msg.px), py: num(msg.py), pz: num(msg.pz),
        facing: num(msg.facing) & 3, moving: !!msg.moving,
      };
      broadcast({ t: 'state', id, state: p.state }, id);
    } else if (msg.t === 'chat') {
      broadcast({ t: 'chat', id, text: String(msg.text || '').slice(0, 120) }, id);
    }
  });
  ws.on('close', () => {
    if (id === null) return;
    const p = players.get(id);
    players.delete(id);
    broadcast({ t: 'leave', id });
    console.log(`- ${p ? p.name : id} — ${players.size} joueur(s)`);
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`HGSS Online prêt sur http://localhost:${PORT}`);
    if (!PASSWORD) console.log('(aucun mot de passe : définis ROOM_PASSWORD pour en mettre un)');
  });
}
module.exports = { server };
