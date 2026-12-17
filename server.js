// Server multiplayer Adveline Pixel. Tanpa dependensi (WebSocket ditulis manual).
// Protokol klien: join{world,name} leave move{x} chat{msg}
// Balasan: hello{id} players{list:[{id,name,x}]} chat{name,msg}
const http = require('http');
const crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Adveline Pixel server OK. Pemain online: ' + clients.size);
});

const clients = new Map(); // id -> client
const worlds = new Map();  // world -> Set(client)
let nextId = 1;

function frame(str) {
  const p = Buffer.from(str);
  let h;
  if (p.length < 126) h = Buffer.from([0x81, p.length]);
  else if (p.length < 65536) { h = Buffer.alloc(4); h[0] = 0x81; h[1] = 126; h.writeUInt16BE(p.length, 2); }
  else { h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(p.length), 2); }
  return Buffer.concat([h, p]);
}
function sendTo(c, obj) { if (!c.dead) try { c.socket.write(frame(JSON.stringify(obj))); } catch (e) {} }
const clean = s => String(s || '').replace(/[^\w .-]/g, '').slice(0, 24);

function leave(c) {
  if (!c.world) return;
  const set = worlds.get(c.world);
  if (set) { set.delete(c); if (!set.size) worlds.delete(c.world); else dirty.add(c.world); }
  c.world = '';
}
function join(c, world, name) {
  leave(c);
  c.world = String(world || 'START').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 32) || 'START';
  c.name = clean(name) || 'Guest';
  if (!worlds.has(c.world)) worlds.set(c.world, new Set());
  worlds.get(c.world).add(c);
  dirty.add(c.world);
}
const dirty = new Set();
setInterval(() => { // kirim daftar pemain ~10x/detik hanya untuk world yang berubah
  for (const w of dirty) {
    const set = worlds.get(w); if (!set) continue;
    const list = [...set].map(c => ({ id: c.id, name: c.name, x: c.x }));
    for (const c of set) sendTo(c, { t: 'players', list });
  }
  dirty.clear();
}, 100);

function onMessage(c, m) {
  const now = Date.now();
  if (now - c.winStart > 1000) { c.winStart = now; c.count = 0; }
  if (++c.count > 40) return; // batas laju
  if (m.t === 'join') join(c, m.world, m.name);
  else if (m.t === 'leave') leave(c);
  else if (m.t === 'move' && c.world) {
    const x = Number(m.x);
    if (isFinite(x)) { c.x = Math.max(0, Math.min(100, x)); dirty.add(c.world); }
  } else if (m.t === 'chat' && c.world) {
    const msg = String(m.msg || '').slice(0, 120);
    if (!msg) return;
    for (const o of worlds.get(c.world) || []) sendTo(o, { t: 'chat', name: c.name, msg });
  }
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const c = { id: 'p' + nextId++, socket, world: '', name: 'Guest', x: 50, dead: false, buf: Buffer.alloc(0), winStart: 0, count: 0 };
  clients.set(c.id, c);
  sendTo(c, { t: 'hello', id: c.id });
  const close = () => { if (c.dead) return; c.dead = true; leave(c); clients.delete(c.id); try { socket.destroy(); } catch (e) {} };
  socket.on('close', close); socket.on('error', close);
  socket.setTimeout(120000, close);
  socket.on('data', d => {
    socket.setTimeout(120000, close);
    c.buf = Buffer.concat([c.buf, d]);
    if (c.buf.length > 1 << 20) return close();
    for (;;) {
      const b = c.buf; if (b.length < 2) return;
      const op = b[0] & 15; let len = b[1] & 127, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      const masked = !!(b[1] & 128);
      if (b.length < off + (masked ? 4 : 0) + len) return;
      let payload = b.subarray(off + (masked ? 4 : 0), off + (masked ? 4 : 0) + len);
      if (masked) { const mk = b.subarray(off, off + 4); payload = Buffer.from(payload.map((v, i) => v ^ mk[i % 4])); }
      c.buf = b.subarray(off + (masked ? 4 : 0) + len);
      if (op === 8) return close();
      if (op === 9) { try { socket.write(Buffer.concat([Buffer.from([0x8A, payload.length]), payload])); } catch (e) {} }
      else if (op === 1) { let m; try { m = JSON.parse(payload.toString()); } catch (e) { continue; } if (m && typeof m === 'object') onMessage(c, m); }
    }
  });
});

server.listen(PORT, () => console.log('Adveline server di port ' + PORT));
