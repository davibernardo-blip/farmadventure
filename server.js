// Farm Adventure: Ilhas Vivas - servidor do multijogador (Node.js, sem dependências)
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const HTML = fs.readFileSync(path.join(__dirname, 'index.html'));
const players = Object.create(null); // id -> dados públicos do jogador
const tokens = Object.create(null);  // id -> token, vinculado no primeiro envio
const lastMsgAt = Object.create(null);
const rate = Object.create(null);    // ip -> contagem de envios na janela atual
const clients = new Set();           // conexões abertas de Server-Sent Events
let dirty = false;

const snapshot = () => JSON.stringify(Object.keys(players).map(id => ({ id, data: players[id] })));
const num = (x, min, max, def) => { x = Number(x); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : def; };
const txt = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, n);
const send = (res, code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(msg); };

function build(id, d, prev) {
  const now = Date.now();
  const v = {
    n: txt(d.n, 14) || 'Fazendeiro',
    x: num(d.x, -30, 30, 0), z: num(d.z, -30, 30, 0), a: num(d.a, -20, 20, 0),
    l: Math.floor(num(d.l, 1, 999, 1)), k: Math.floor(num(d.k, 0, 1e12, 0)),
    on: d.on !== false, ts: now,
    msg: prev ? prev.msg : '', mts: prev ? prev.mts : 0
  };
  const mts = Number(d.mts) || 0, msg = txt(d.msg, 120);
  if (msg && mts > v.mts && now - (lastMsgAt[id] || 0) > 700) {
    v.msg = msg; v.mts = mts; lastMsgAt[id] = now;
  }
  return v;
}

function write(res, body) {
  let b;
  try { b = JSON.parse(body); } catch (e) { return send(res, 400, 'json invalido'); }
  const m = /^players\/([A-Za-z0-9_-]{8,64})$/.exec(String(b.path || ''));
  const token = String(b.token || '');
  if (!m || token.length < 16 || token.length > 128) return send(res, 400, 'dados invalidos');
  const id = m[1];
  if (tokens[id] === undefined) tokens[id] = token;
  else if (tokens[id] !== token) return send(res, 403, 'proibido');
  const data = b.data && typeof b.data === 'object' ? b.data : {};
  const prev = players[id];
  const src = b.op === 'update' ? Object.assign({}, prev || {}, data) : data;
  players[id] = build(id, src, prev);
  dirty = true;
  send(res, 200, 'ok');
}

// envia a ilha inteira para todos, no máximo a cada 150 ms
setInterval(() => {
  if (!dirty) return;
  dirty = false;
  const msg = 'data: ' + snapshot() + '\n\n';
  for (const r of clients) r.write(msg);
}, 150);

// remove jogadores sem atividade há 10 minutos
setInterval(() => {
  const cut = Date.now() - 10 * 60 * 1000;
  for (const id in players) if (players[id].ts < cut) { delete players[id]; dirty = true; }
}, 30000);

// mantém as conexões de eventos vivas em proxies
setInterval(() => { for (const r of clients) r.write(': ping\n\n'); }, 25000);

// limpa o controle de envios por IP
setInterval(() => {
  const cut = Date.now() - 60000;
  for (const ip in rate) if (rate[ip].t < cut) delete rate[ip];
}, 60000);

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.writeHead(204);
    return res.end();
  }
  const url = req.url.split('?')[0];

  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(HTML);
  }

  if (req.method === 'GET' && url === '/ping') return send(res, 200, 'ok');

  if (req.method === 'GET' && url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('data: ' + snapshot() + '\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (req.method === 'POST' && url === '/write') {
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
    const now = Date.now();
    const r = rate[ip] || (rate[ip] = { t: now, n: 0 });
    if (now - r.t > 1000) { r.t = now; r.n = 0; }
    if (++r.n > 60) return send(res, 429, 'devagar');
    let body = '';
    req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', () => write(res, body));
    return;
  }

  send(res, 404, 'nao encontrado');
});

server.listen(PORT, () => console.log('Farm Adventure rodando em http://localhost:' + PORT));