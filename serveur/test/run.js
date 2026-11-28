// Tests : node test/run.js
'use strict';
const assert = require('assert');
const HGSSMemory = require('../../memory.js');
const { HEADER_OFFSET, O, FX_TILE, FX_HALF } = HGSSMemory.constants;

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('  ÉCHEC  ' + name + '\n', e); process.exitCode = 1; }
}

// Faux en-tête de ROM SoulSilver FR
const header = new Uint8Array(0x20);
Buffer.from('POKEMON SS\0\0IPGF01').copy(Buffer.from(header.buffer));

function writePlayer(dv, off, { mapId, x, y, z, facing, dx = 0 }) {
  dv.setUint32(off + O.flags, 0x201, true);           // actif + visible
  dv.setUint32(off + O.id, 255, true);
  dv.setUint32(off + O.mapId, mapId, true);
  dv.setUint32(off + O.facing, facing, true);
  dv.setUint32(off + O.curX, x, true);
  dv.setInt32(off + O.curY, y, true);
  dv.setUint32(off + O.curZ, z, true);
  dv.setInt32(off + O.posX, x * FX_TILE + FX_HALF + dx, true);
  dv.setInt32(off + O.posY, y * 0x1000, true);
  dv.setInt32(off + O.posZ, z * FX_TILE + FX_HALF, true);
  dv.setUint32(off + O.manager, 0x0221A000, true);
}

function makeHeap(size, base, playerRel, { fakeCopyAt } = {}) {
  const heap = new Uint8Array(size);
  const dv = new DataView(heap.buffer);
  heap.set(header.slice(0, 16), base + HEADER_OFFSET);
  if (fakeCopyAt !== undefined) heap.set(header.slice(0, 16), fakeCopyAt); // la ROM elle-même
  // un leurre : id 255 mais structure incohérente
  dv.setUint32(base + 0x1000 + O.id, 255, true);
  // le Pokémon qui suit (id 253) ne doit pas être pris pour le joueur
  writePlayer(dv, base + playerRel - 0x12C, { mapId: 7, x: 700, y: 0, z: 400, facing: 1 });
  dv.setUint32(base + playerRel - 0x12C + O.id, 253, true);
  writePlayer(dv, base + playerRel, { mapId: 7, x: 701, y: 0, z: 400, facing: 1 });
  return { heap, dv };
}

(async () => {
  console.log('Lecture mémoire');

  await test('trouve la RAM et le joueur malgré une 2e copie de l\'en-tête', () => {
    const base = 0x900000, rel = 0x2345A0;
    const { heap } = makeHeap(24 << 20, base, rel, { fakeCopyAt: 0x500000 });
    const m = new HGSSMemory(() => heap, header);
    const s = m.read(0);
    assert.ok(s, 'joueur trouvé');
    assert.strictEqual(m.ramBase, base);
    assert.strictEqual(m.playerAddress(), 0x02000000 + rel);
    assert.deepStrictEqual([s.mapId, s.x, s.z, s.facing], [7, 701, 400, 1]);
  });

  await test('suit le déplacement image par image', () => {
    const base = 0x900000, rel = 0x2345A0;
    const { heap, dv } = makeHeap(24 << 20, base, rel);
    const m = new HGSSMemory(() => heap, header);
    m.read(0);
    writePlayer(dv, base + rel, { mapId: 7, x: 702, y: 0, z: 400, facing: 3, dx: -0x8000 });
    const s = m.read(10);
    assert.strictEqual(s.x, 702); assert.strictEqual(s.facing, 3);
    assert.strictEqual(s.px, 702 * FX_TILE + FX_HALF - 0x8000);
  });

  await test('renvoie null en combat puis retrouve le joueur (nouvelle adresse)', () => {
    const base = 0x900000, rel = 0x2345A0;
    const { heap, dv } = makeHeap(24 << 20, base, rel);
    const m = new HGSSMemory(() => heap, header);
    m.read(0);
    dv.setUint32(base + rel + O.flags, 0, true); // objet détruit
    assert.strictEqual(m.read(1000), null);
    writePlayer(dv, base + 0x300000, { mapId: 12, x: 5, y: 0, z: 9, facing: 0 });
    const s = m.read(2000);
    assert.ok(s); assert.strictEqual(s.mapId, 12);
    assert.strictEqual(m.playerAddress(), 0x02300000);
  });

  await test('survit à une réallocation du tas', () => {
    const a = makeHeap(24 << 20, 0x900000, 0x2345A0);
    let heap = a.heap;
    const m = new HGSSMemory(() => heap, header);
    m.read(0);
    heap = makeHeap(32 << 20, 0x1200000, 0x111110).heap;
    const s = m.read(1000); // ancienne adresse invalide → rescan immédiat
    assert.ok(s); assert.strictEqual(m.ramBase, 0x1200000);
  });

  await test('scan complet en temps raisonnable', () => {
    const { heap } = makeHeap(64 << 20, 0x3000000, 0x3F0000, { fakeCopyAt: 0x100000 });
    const m = new HGSSMemory(() => heap, header);
    const t = Date.now(); m.read(0); const ms = Date.now() - t;
    console.log(`      (${ms} ms pour un tas de 64 Mo)`);
    assert.ok(ms < 1500);
    const empty = new Uint8Array(64 << 20); empty.set(header.slice(0, 16), 0x3000000 + HEADER_OFFSET);
    const m2 = new HGSSMemory(() => empty, header);
    const t2 = Date.now(); assert.strictEqual(m2.read(0), null);
    console.log(`      (${Date.now() - t2} ms quand le joueur est absent)`);
  });

  console.log('Serveur');
  const WebSocket = require('ws');
  async function startServer(password) {
    delete require.cache[require.resolve('../server.js')];
    process.env.ROOM_PASSWORD = password || '';
    const { server } = require('../server.js');
    await new Promise((r) => server.listen(0, r));
    return server;
  }
  function client(port) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const inbox = [];
    let waiter = null;
    ws.on('message', (d) => { inbox.push(JSON.parse(d)); if (waiter) waiter(); });
    ws.next = (t) => new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error('timeout ' + t)), 2000);
      const check = () => {
        const i = inbox.findIndex((m) => m.t === t);
        if (i >= 0) { clearTimeout(timer); waiter = null; res(inbox.splice(i, 1)[0]); }
      };
      waiter = check; check();
    });
    return new Promise((r) => ws.on('open', () => r(ws)));
  }

  await test('deux joueurs se voient et reçoivent les positions', async () => {
    const server = await startServer();
    const port = server.address().port;
    const a = await client(port);
    a.send(JSON.stringify({ t: 'hello', name: 'Théo' }));
    const wa = await a.next('welcome');
    assert.strictEqual(wa.players.length, 0);
    const b = await client(port);
    b.send(JSON.stringify({ t: 'hello', name: 'Pote' }));
    const wb = await b.next('welcome');
    assert.strictEqual(wb.players[0].name, 'Théo');
    const j = await a.next('join');
    assert.strictEqual(j.player.name, 'Pote');
    a.send(JSON.stringify({ t: 'state', mapId: 7, x: 701, y: 0, z: 400, px: 1, py: 2, pz: 3, facing: 6, moving: true }));
    const st = await b.next('state');
    assert.deepStrictEqual(st.state, { mapId: 7, x: 701, y: 0, z: 400, px: 1, py: 2, pz: 3, facing: 2, moving: true });
    b.close();
    const l = await a.next('leave');
    assert.strictEqual(l.id, wb.id);
    a.close(); server.close();
  });

  await test('le mot de passe est vérifié', async () => {
    const server = await startServer('pikachu');
    const port = server.address().port;
    const bad = await client(port);
    bad.send(JSON.stringify({ t: 'hello', name: 'X', password: 'non' }));
    assert.strictEqual((await bad.next('error')).message, 'Mot de passe incorrect');
    const good = await client(port);
    good.send(JSON.stringify({ t: 'hello', name: 'Y', password: 'pikachu' }));
    await good.next('welcome');
    good.close(); server.close();
  });

  await test('sert le site', async () => {
    const server = await startServer();
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.strictEqual(res.status, 200);
    assert.ok((await res.text()).includes('HGSS'));
    assert.strictEqual((await fetch(`http://127.0.0.1:${port}/../server.js`)).status !== 200, true);
    server.close();
  });

  console.log(`\n${passed} test(s) réussi(s)`);
})();
