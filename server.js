'use strict';

/* ============================================================
   RUNNING FIRE — authoritative multiplayer server
   Serves the static client and runs the shared sim in Node.
   Start with:  node server.js   (PORT default 8787)
   ============================================================ */

const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { WebSocketServer } = require('ws');

const ROOT = __dirname;
const PORT = parseInt(process.env.PORT || '8787', 10);
const SEED = 20241207;
const TICK_HZ = 20;
const STEP = 1 / 60;
const TEST_HOOKS = process.env.RF_TEST === '1';

/* ---------------- headless browser shims ---------------- */

function makeNoop() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(target, prop) {
      if (prop === Symbol.toPrimitive) return () => 0;
      if (prop === 'toString') return () => '';
      if (prop === 'valueOf') return () => 0;
      if (prop === 'length') return 0;
      return proxy;
    },
    set() { return true; },
    apply() { return proxy; },
    construct() { return proxy; },
  });
  return proxy;
}

const sharedNoop = makeNoop();
const fakeCanvas = {
  width: 16, height: 16, style: {},
  getContext() { return sharedNoop; },
  addEventListener() {}, removeEventListener() {},
};

const fakeDocument = {
  createElement() { return fakeCanvas; },
  getElementById() { return null; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener() {}, removeEventListener() {},
  body: { classList: { add() {}, remove() {}, toggle() {} } },
};

class AudioSystem { constructor() { return makeNoop(); } }
class UI { constructor() { return makeNoop(); } }
class Input {
  constructor() {
    this.mouse = { x: 0, y: 0, down: false };
    this.keys = Object.create(null);
  }
  down() { return false; }
  consume() { return false; }
  clearPressed() {}
  onResize() {}
}

const sandbox = {
  console, Math, JSON, Date, performance,
  setTimeout, clearTimeout, setInterval, clearInterval,
  document: fakeDocument,
  window: {
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    addEventListener() {}, removeEventListener() {},
    AudioContext: undefined, webkitAudioContext: undefined,
  },
  AudioSystem, UI, Input,
  requestAnimationFrame() { return 0; },
  __core: null,
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const CORE_FILES = ['js/utils.js', 'js/world.js', 'js/entities.js', 'js/projectiles.js', 'js/game.js'];
let bundle = '';
for (const f of CORE_FILES) bundle += fs.readFileSync(path.join(ROOT, f), 'utf8') + '\n;\n';
bundle += `
  globalThis.__core = {
    Game, buildWorld, Soldier, Bullet, Grenade,
    WEAPONS, DIFFS, PICKUP_INFO, TEAM_STYLE,
    clamp, dist, dist2, rand, chance, lerp,
  };
`;
vm.runInContext(bundle, sandbox, { filename: 'running-fire-core.js' });

const Core = sandbox.__core;
const game = new Core.Game(fakeCanvas);
const WORLD_W = game.world.w;
const WORLD_H = game.world.h;

game.net = { events: [] };
game.updateCamera = function () {};
game.updateUIState = function () {};

let resetT = 0;
let winner = -1;

game.endGame = function (win) {
  if (resetT > 0) return;
  resetT = 12;
  winner = win ? 0 : 1;
  const label = win ? 'GREEN' : 'RED';
  game.emit({ k: 'roundover', winner, text: `${label} FORCES HOLD THE VALLEY`, color: win ? '#b6d36a' : '#e06a4d' });
  game.emit({ k: 'feed', text: `ROUND OVER — ${label} VICTORY`, color: win ? '#b6d36a' : '#e06a4d' });
};

game.resetMatch();
game.state = 'playing';

/* ---------------- clients ---------------- */

const clients = new Map();
let clientSeq = 100;

function makeInput() {
  return {
    keys: Object.create(null),
    mouse: { down: false },
    aim: { x: WORLD_W / 2, y: WORLD_H / 2 },
    actions: new Set(),
    down(code) { return !!this.keys[code]; },
    consume(code) {
      if (this.actions.has(code)) { this.actions.delete(code); return true; }
      return false;
    },
  };
}

function send(ws, obj) {
  if (ws.readyState === 1) {
    try { ws.send(JSON.stringify(obj)); } catch (e) { /* ignore */ }
  }
}

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^\w \-.]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);
}

function teamHasBase(team) {
  return game.world.bases.some((b) => b.owner === team);
}

function chooseTeam(requested) {
  if (requested === 0 || requested === 1) {
    if (teamHasBase(requested)) return requested;
  }
  const counts = [0, 0];
  for (const c of clients.values()) counts[c.team]++;
  const options = [0, 1].filter(teamHasBase);
  if (!options.length) return -1;
  options.sort((a, b) => counts[a] - counts[b] || Math.random() - 0.5);
  return options[0];
}

function spawnHumanSoldier(c) {
  const base = game.getDefendBase(c.team) || game.world.bases.find((b) => b.owner === c.team);
  if (!base) return false;
  let s = game.spawnSoldier(c.team, base, 'attack', {
    weapon: 'rifle', human: true, netId: c.id, name: c.name, invuln: 3,
  });
  if (!s) {
    s = new Core.Soldier(game, c.team, base.x, base.y, {
      weapon: 'rifle', human: true, netId: c.id, name: c.name, invuln: 3,
    });
    game.soldiers.push(s);
  }
  s.ctrl = c.input;
  s.human = true;
  s.netId = c.id;
  s.name = c.name;
  s.stats = c.stats;
  s.grenades = 3;
  s.grenadeCd = 0.5;
  c.soldier = s;
  return true;
}

function respawnHuman(c) {
  const s = c.soldier;
  if (!s) { spawnHumanSoldier(c); return; }
  const base = game.getDefendBase(s.team) || game.world.bases.find((b) => b.owner === s.team);
  if (!base) { s.respawnT = 1.0; return; }
  const pt = game.pickSpawnPoint(base, 24, Math.min(120, base.r * 0.55)) || { x: base.x, y: base.y };
  s.x = pt.x; s.y = pt.y;
  s.vx = 0; s.vy = 0;
  s.angle = s.team === 0 ? 0 : Math.PI;
  s.aimAngle = s.angle;
  s.hp = s.maxHp;
  s.alive = true;
  s.invuln = 2.5;
  s.weapon = Core.WEAPONS.rifle;
  s.mag = s.weapon.mag;
  s.reloadT = 0;
  s.heat = 0;
  s.triggerHeld = false;
  s.respawnT = 0;
  s.grenadeCd = 0.5;
  s.stamina = 100;
  s.grenades = 3;
  c.input.actions.clear();
  game.emit({ k: 'respawn', to: c.id });
}

function handleJoin(ws, msg) {
  if (ws.client) return;
  const requested = msg.team === 0 || msg.team === '0' ? 0
    : msg.team === 1 || msg.team === '1' ? 1 : 'auto';
  const team = chooseTeam(requested);
  if (team < 0) {
    send(ws, { type: 'error', message: 'NO BASE AVAILABLE — ROUND IS RESETTING' });
    return;
  }
  const name = sanitizeName(msg.name) || `SOLDIER-${clientSeq + 1}`;
  const c = {
    id: ++clientSeq,
    ws,
    name,
    team,
    input: makeInput(),
    stats: { kills: 0, deaths: 0, captures: 0, score: 0, shots: 0, hits: 0 },
    soldier: null,
    lastSeen: Date.now(),
  };
  clients.set(ws, c);
  ws.client = c;
  if (!spawnHumanSoldier(c)) {
    clients.delete(ws);
    ws.client = null;
    send(ws, { type: 'error', message: 'SPAWN FAILED — TRY AGAIN' });
    return;
  }
  send(ws, { type: 'joined', id: c.id, name: c.name, team: c.team, seed: SEED, tickRate: TICK_HZ });
  game.emit({
    k: 'feed',
    text: `${name} JOINED — ${team === 0 ? 'GREEN' : 'RED'} TEAM`,
    color: team === 0 ? '#b6d36a' : '#e06a4d',
  });
}

const ALLOWED_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

function handleInput(ws, msg) {
  const c = ws.client;
  if (!c) return;
  const inp = c.input;
  const keys = msg.keys || {};
  for (const k of ALLOWED_KEYS) inp.keys[k] = !!keys[k];
  inp.mouse.down = !!msg.fire;
  if (msg.aim && Number.isFinite(msg.aim.x) && Number.isFinite(msg.aim.y)) {
    inp.aim.x = Math.max(0, Math.min(WORLD_W, msg.aim.x));
    inp.aim.y = Math.max(0, Math.min(WORLD_H, msg.aim.y));
  }
  if (Array.isArray(msg.actions)) {
    for (const a of msg.actions) {
      if (a === 'KeyR' || a === 'KeyG' || a === 'KeyE') inp.actions.add(a);
    }
  }
  c.lastSeen = Date.now();
}

function removeClient(ws) {
  const c = clients.get(ws);
  if (!c) return;
  if (c.soldier) {
    const idx = game.soldiers.indexOf(c.soldier);
    if (idx >= 0) game.soldiers.splice(idx, 1);
  }
  clients.delete(ws);
  ws.client = null;
  game.emit({ k: 'feed', text: `${c.name} LEFT THE FIGHT`, color: '#9a9c88' });
}

/* ---------------- simulation ---------------- */

let acc = 0;
let lastTime = performance.now();
let lastBroadcast = 0;

function step(dt) {
  game.update(dt);

  for (const c of clients.values()) {
    const s = c.soldier;
    if (!s || s.alive) continue;
    s.respawnT -= dt;
    if (s.respawnT <= 0) respawnHuman(c);
  }
}

function doReset() {
  resetT = 0;
  winner = -1;
  game.resetMatch();
  game.state = 'playing';
  for (const c of clients.values()) {
    spawnHumanSoldier(c);
    game.emit({ k: 'respawn', to: c.id });
  }
  game.emit({ k: 'reset' });
  game.emit({ k: 'feed', text: 'NEW ROUND — VALLEY RESET', color: '#d7d5bd' });
  console.log(`[match] reset for ${clients.size} player(s)`);
}

function buildSnapshot() {
  const players = [];
  for (const c of clients.values()) {
    const s = c.soldier;
    if (!s) continue;
    players.push({
      id: c.id, name: c.name, team: c.team,
      x: Math.round(s.x), y: Math.round(s.y),
      hp: Math.round(s.hp), alive: s.alive ? 1 : 0,
      respawn: +Math.max(0, s.respawnT).toFixed(1),
      kills: c.stats.kills, deaths: c.stats.deaths,
      caps: c.stats.captures, score: c.stats.score,
      shots: c.stats.shots, hits: c.stats.hits,
      weapon: s.weapon.key, mag: s.mag,
      reload: +Math.max(0, s.reloadT).toFixed(2),
      stamina: Math.round(s.stamina), grenades: s.grenades,
      heat: +s.heat.toFixed(2), aim: +s.aimAngle.toFixed(2),
    });
  }

  const soldiers = [];
  for (const s of game.soldiers) {
    if (!s.alive && !s.human) continue;
    soldiers.push([
      s.id, s.netId || 0, s.team,
      Math.round(s.x), Math.round(s.y),
      Math.round(s.angle * 100) / 100, Math.round(s.aimAngle * 100) / 100,
      Math.round(s.hp), s.alive ? 1 : 0, s.moving ? 1 : 0,
      +s.muzzle.toFixed(2), +s.hitFlash.toFixed(2), s.weapon.key, s.human ? 1 : 0,
    ]);
  }

  const bullets = game.bullets.map((b) => [
    b.id, Math.round(b.x), Math.round(b.y), Math.round(b.px), Math.round(b.py),
    Math.round(b.angle * 100) / 100, b.weapon.key,
  ]);
  const grenades = game.grenades.map((g) => [
    g.id, Math.round(g.sx), Math.round(g.sy), Math.round(g.tx), Math.round(g.ty),
    +g.t.toFixed(3), g.team,
  ]);
  const bases = game.world.bases.map((b) => [
    b.owner, b.capTeam, +b.capProgress.toFixed(3), b.underAttack ? 1 : 0, +b.flash.toFixed(2),
  ]);
  const pickups = game.world.pickups.map((p) => (p.active ? 1 : 0));
  const corpses = game.corpses.map((c) => [
    Math.round(c.x), Math.round(c.y), Math.round(c.angle * 100) / 100,
    c.team, +c.t.toFixed(1), +(c.phase || 0).toFixed(2),
  ]);
  const decals = game.decals.map((d) => [
    Math.round(d.x), Math.round(d.y), Math.round(d.r), +d.t.toFixed(1),
    d.burn ? 1 : 0, d.tone ? 1 : 0,
  ]);
  const events = game.net.events;
  game.net.events = [];

  return {
    t: +game.time.toFixed(2),
    state: resetT > 0 ? 'intermission' : 'playing',
    winner,
    resetIn: +Math.max(0, resetT).toFixed(1),
    players, soldiers, bullets, grenades, bases, pickups, corpses, decals, events,
  };
}

function broadcast() {
  if (!clients.size) { game.net.events.length = 0; return; }
  const snap = buildSnapshot();
  const payload = JSON.stringify({ type: 'snap', ...snap });
  for (const c of clients.values()) {
    if (c.ws.readyState === 1) {
      try { c.ws.send(payload); } catch (e) { /* ignore */ }
    }
  }
}

function loop() {
  const now = performance.now();
  let dt = (now - lastTime) / 1000;
  lastTime = now;
  if (dt > 0.2) dt = 0.2;

  if (resetT > 0) {
    resetT -= dt;
    if (resetT <= 0) doReset();
  }

  acc += dt;
  let steps = 0;
  while (acc >= STEP && steps < 5) {
    step(STEP);
    acc -= STEP;
    steps++;
  }
  if (acc > STEP * 5) acc = 0;

  if (now - lastBroadcast >= 1000 / TICK_HZ) {
    lastBroadcast = now;
    broadcast();
  }
  setTimeout(loop, 4);
}

/* ---------------- http + static files ---------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch (e) { res.writeHead(400); res.end('bad request'); return; }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  if (TEST_HOOKS && pathname === '/__test/reset') {
    doReset();
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('reset');
    return;
  }
  if (TEST_HOOKS && pathname === '/__test/end') {
    const win = new URL(req.url, 'http://localhost').searchParams.get('win') !== '0';
    game.endGame(win);
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ending');
    return;
  }
  if (req.url === '/') {
    res.writeHead(302, { Location: '/?mp=1' });
    res.end();
    return;
  }
  const file = path.join(ROOT, pathname);
  const rel = path.relative(ROOT, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

wss.on('connection', (ws) => {
  ws.client = null;
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (e) { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'join') handleJoin(ws, msg);
    else if (msg.type === 'input') handleInput(ws, msg);
    else if (msg.type === 'ping') send(ws, { type: 'pong', t: Date.now() });
  });
  ws.on('close', () => removeClient(ws));
  ws.on('error', () => removeClient(ws));
  send(ws, { type: 'hello', seed: SEED, tickRate: TICK_HZ });
});

server.listen(PORT, () => {
  console.log('==============================================');
  console.log(' RUNNING FIRE — multiplayer server');
  console.log(` http://localhost:${PORT}/          (multiplayer)`);
  console.log(` http://localhost:${PORT}/?solo=1    (single-player)`);
  console.log(` ws://localhost:${PORT}/ws`);
  console.log('==============================================');
});

loop();
