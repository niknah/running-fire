'use strict';

/* ============================================================
   RUNNING FIRE — multiplayer client
   Renders authoritative snapshots from server.js.
   ============================================================ */

class NetGame {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.view = { w: 1280, h: 720, dpr: 1 };
    this.world = buildWorld(20241207);
    this.audio = new AudioSystem(this);
    this.input = new Input(this);

    this.state = 'menu';
    this.time = 0;
    this.camera = {
      x: this.world.bases[3].x, y: this.world.bases[3].y,
      zoom: 0.8, baseZoom: 0.8, userZoom: 1, shake: 0, shakeX: 0, shakeY: 0,
    };
    this.mouseWorld = { x: this.camera.x, y: this.camera.y };

    this.soldiers = [];
    this.bullets = [];
    this.grenades = [];
    this.particles = [];
    this.rings = [];
    this.corpses = [];
    this.decals = [];
    this.feed = [];
    this.toasts = [];
    this.spatial = new SpatialHash(90);
    this.soldierById = new Map();
    this.bulletById = new Map();
    this.grenadeById = new Map();

    this.player = null;
    this.selfData = null;
    this.myTeam = 0;
    this.playerName = '';
    this.stats = { kills: 0, deaths: 0, captures: 0, score: 0, shots: 0, hits: 0 };
    this.hitmarker = 0;
    this.damageFlash = 0;
    this.damageDir = null;
    this.nearPickup = null;

    this.diff = {
      key: 'net', label: 'MULTIPLAYER',
      aiDamage: 1, aiSpread: 1, aiReaction: 1, aiSpeed: 1,
      spawnMul: 1, teamCap: 99, playerHeal: 1,
    };

    this.attractTimer = 0;
    this.attractBase = 3;
    this.resultWin = false;
    this.lastFrame = 0;
    this.running = false;
    this.serverSeed = 20241207;

    /* network */
    this.ws = null;
    this.connecting = false;
    this.connected = false;
    this.joined = false;
    this.wantJoin = false;
    this.clientId = null;
    this.teamChoice = 'auto';
    this.inputAcc = 0;
    this.pendingActions = new Set();
    this.lastSnap = null;
    this.deathVisible = false;
    this.deathTotal = 4.5;
    this.reconnectTimer = null;
    this.netStatus = null;
    this.nameInput = null;

    this.resize();
    this.ui = new UI(this);
    this.ui.showMenu();
    this.ui.showMute(this.audio.muted);

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('blur', () => {
      this.input.keys = Object.create(null);
      this.input.mouse.down = false;
    });

    this.setupNetUI();
    this.connect();
  }

  /* ---------------- UI wiring ---------------- */

  setupNetUI() {
    document.body.classList.add('net');
    this.nameInput = document.getElementById('callsign');
    this.netStatus = document.getElementById('net-status');
    const fields = document.getElementById('net-fields');
    if (fields) fields.classList.remove('hidden');

    const deploy = document.getElementById('deploy');
    if (deploy) {
      const label = deploy.querySelector('span');
      if (label) label.textContent = 'JOIN BATTLE';
      const arrow = deploy.querySelector('i');
      if (arrow) arrow.textContent = '▸';
    }
    const eyebrow = document.querySelector('#screen-menu .eyebrow');
    if (eyebrow) eyebrow.innerHTML = 'NETWORK WARFARE <span class="slashes">///</span> SECTOR 7';
    const tagline = document.querySelector('#screen-menu .tagline');
    if (tagline) tagline.textContent = 'One valley. Every soldier is real.';
    const foot = document.querySelector('#screen-menu .foot');
    if (foot) foot.textContent = 'Capture every flag as a team. Real players hold the line beside you.';
    const pEyebrow = document.querySelector('#screen-pause .eyebrow');
    if (pEyebrow) pEyebrow.textContent = 'MULTIPLAYER PAUSE';
    const pHint = document.querySelector('#screen-pause .hint');
    if (pHint) pHint.textContent = 'The battle keeps running while this menu is open.';

    document.querySelectorAll('#team-pick button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.teamChoice = btn.dataset.team;
        document.querySelectorAll('#team-pick button').forEach((b) => b.classList.toggle('active', b === btn));
        this.audio.init();
        this.audio.uiClick();
      });
    });

    this.updateNetStatus('CONNECTING…', '');
  }

  updateNetStatus(text, cls) {
    if (!this.netStatus) return;
    this.netStatus.textContent = text;
    this.netStatus.className = 'net-status' + (cls ? ' ' + cls : '');
  }

  updateTeamUI() {
    const dots = document.querySelectorAll('#minimap-wrap .mm-footer .dot');
    if (dots.length === 2) {
      dots[0].className = 'dot ' + (this.myTeam === 1 ? 'red' : 'green');
      dots[1].className = 'dot ' + (this.myTeam === 1 ? 'green' : 'red');
    }
  }

  /* ---------------- connection ---------------- */

  socketUrls() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const urls = [`${proto}://${location.host}/ws`];
    if (location.port !== '8787') urls.push(`${proto}://${location.hostname}:8787/ws`);
    return urls;
  }

  connect() {
    if (this.connecting) return;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    this.connecting = true;
    const urls = this.socketUrls();
    let i = 0;

    const attempt = () => {
      if (i >= urls.length) {
        this.connecting = false;
        this.connected = false;
        this.updateNetStatus('SERVER OFFLINE — RUN node server.js', 'bad');
        this.scheduleReconnect();
        return;
      }
      const url = urls[i++];
      let ws;
      try { ws = new WebSocket(url); } catch (e) { attempt(); return; }
      let settled = false;

      const fail = () => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch (e) { /* ignore */ }
        attempt();
      };

      ws.onopen = () => {
        settled = true;
        this.connecting = false;
        this.connected = true;
        this.ws = ws;
        this.bindSocket(ws);
        this.updateNetStatus('CONNECTED — READY TO DEPLOY', 'ok');
        if (this.wantJoin && !this.joined) this.sendJoin();
      };
      ws.onerror = () => fail();
      ws.onclose = () => { if (!settled) fail(); };
    };

    attempt();
  }

  bindSocket(ws) {
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      const wasJoined = this.joined;
      this.connected = false;
      this.joined = false;
      this.ws = null;
      this.clientId = null;
      this.state = 'menu';
      this.player = null;
      this.selfData = null;
      this._camInit = false;
      this.ui.showMenu();
      if (this.deathVisible) { this.ui.hideDeath(); this.deathVisible = false; }
      this.updateNetStatus(wasJoined ? 'DISCONNECTED — RECONNECTING…' : 'CONNECTING…', 'bad');
      this.wantJoin = wasJoined;
      this.scheduleReconnect();
    };
    ws.onerror = () => { /* close follows */ };
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 2500);
  }

  onMessage(msg) {
    if (msg.type === 'hello') {
      this.serverSeed = msg.seed || this.serverSeed;
    } else if (msg.type === 'joined') {
      this.clientId = msg.id;
      this.playerName = msg.name;
      this.myTeam = msg.team === 1 ? 1 : 0;
      this.updateTeamUI();
      this.joined = true;
      this.wantJoin = false;
      this.state = 'playing';
      this.ui.hideMenu();
      this.ui.hidePause();
      this.ui.hideResult();
      this.ui.hideDeath();
      this.ui.showGameUI();
      this.deathVisible = false;
      this.updateNetStatus('IN BATTLE — ' + (msg.team === 0 ? 'GREEN TEAM' : 'RED TEAM'), 'ok');
      this.toast('DEPLOYED — GOOD LUCK', '#b6d36a', 3);
      this.audio.init();
    } else if (msg.type === 'error') {
      this.wantJoin = false;
      this.updateNetStatus(msg.message || 'SERVER ERROR', 'bad');
      this.toast(msg.message || 'SERVER ERROR', '#e06a4d', 3.2);
    } else if (msg.type === 'snap') {
      this.applySnapshot(msg);
    }
  }

  joinBattle() {
    if (this.joined || this.wantJoin) return;
    this.audio.init();
    this.wantJoin = true;
    if (this.ws && this.ws.readyState === 1) this.sendJoin();
    else {
      this.updateNetStatus('CONNECTING…', '');
      this.connect();
    }
  }

  sendJoin() {
    if (!this.ws || this.ws.readyState !== 1) return;
    const name = (this.nameInput && this.nameInput.value.trim()) || 'SOLDIER';
    const raw = this.teamChoice;
    const team = raw === 'auto' ? 'auto' : Number(raw);
    this.updateNetStatus('JOINING BATTLE…', '');
    this.ws.send(JSON.stringify({ type: 'join', name, team }));
  }

  /* ---------------- snapshot ---------------- */

  applySnapshot(snap) {
    this.lastSnap = snap;
    this.serverState = snap.state;

    const B = snap.bases || [];
    for (let i = 0; i < this.world.bases.length && i < B.length; i++) {
      const b = this.world.bases[i], d = B[i];
      b.owner = d[0];
      b.capTeam = d[1];
      b.capProgress = d[2];
      b.underAttack = d[3];
      b.flash = d[4];
    }

    const P = snap.pickups || [];
    for (let i = 0; i < this.world.pickups.length && i < P.length; i++) {
      this.world.pickups[i].active = !!P[i];
    }

    const nameById = new Map();
    this.selfData = null;
    for (const p of snap.players || []) {
      nameById.set(p.id, p.name);
      if (p.id === this.clientId) { this.selfData = p; this.myTeam = p.team === 1 ? 1 : 0; }
    }

    /* soldiers */
    const seen = new Set();
    for (const row of snap.soldiers || []) {
      const [id, netId, team, x, y, angle, aimAngle, hp, alive, moving, muzzle, hitFlash, wk, human] = row;
      seen.add(id);
      let s = this.soldierById.get(id);
      if (!s) {
        s = new Soldier(this, team, x, y, { weapon: wk });
        s.id = id;
        s.x = x; s.y = y;
        s.walkPhase = (id * 1.7) % TAU;
        this.soldierById.set(id, s);
        this.soldiers.push(s);
      }
      s.team = team;
      s.netId = netId || null;
      s.human = !!human;
      s.name = human ? (nameById.get(netId) || null) : null;
      s.tx = x; s.ty = y;
      if (Math.hypot(x - s.x, y - s.y) > 520) { s.x = x; s.y = y; }
      s.angle = angle;
      s.aimAngle = aimAngle;
      s.hp = hp;
      s.alive = !!alive;
      s.moving = !!moving;
      s.muzzle = Math.max(s.muzzle || 0, muzzle);
      s.hitFlash = Math.max(s.hitFlash || 0, hitFlash);
      if (WEAPONS[wk] && s.weapon.key !== wk) {
        s.weapon = WEAPONS[wk];
        s.maxHp = 100;
      }
    }
    this.soldiers = this.soldiers.filter((s) => seen.has(s.id));
    for (const id of [...this.soldierById.keys()]) if (!seen.has(id)) this.soldierById.delete(id);

    /* local player */
    this.player = null;
    for (const s of this.soldiers) {
      if (s.netId && s.netId === this.clientId) {
        s.isPlayer = true;
        this.player = s;
      } else {
        s.isPlayer = false;
      }
    }
    if (this.selfData && this.player) {
      const p = this.player;
      p.maxHp = 100;
      p.hp = this.selfData.hp;
      p.alive = !!this.selfData.alive;
      p.aimAngle = this.selfData.aim;
      p.mag = this.selfData.mag;
      p.reloadT = this.selfData.reload;
      p.grenades = this.selfData.grenades;
      p.stamina = this.selfData.stamina;
      p.heat = this.selfData.heat;
      if (WEAPONS[this.selfData.weapon]) p.weapon = WEAPONS[this.selfData.weapon];
      this.stats.kills = this.selfData.kills;
      this.stats.deaths = this.selfData.deaths;
      this.stats.captures = this.selfData.caps;
      this.stats.score = this.selfData.score;
      this.stats.shots = this.selfData.shots || 0;
      this.stats.hits = this.selfData.hits || 0;

      if (!this._camInit || dist2(p.x, p.y, this.camera.x, this.camera.y) > 900 * 900) {
        this.camera.x = p.x;
        this.camera.y = p.y;
        this._camInit = true;
      }
    }

    /* death overlay */
    if (this.selfData && !this.selfData.alive) {
      if (!this.deathVisible) {
        this.deathVisible = true;
        this.deathTotal = Math.max(1, this.selfData.respawn);
        this.ui.showDeath(this.deathTotal);
      }
    } else if (this.deathVisible) {
      this.deathVisible = false;
      this.ui.hideDeath();
      this.toast('REDEPLOYED', '#b6d36a', 2);
    }

    /* bullets */
    const bseen = new Set();
    for (const row of snap.bullets || []) {
      const [id, x, y, px, py, angle, wk] = row;
      bseen.add(id);
      let b = this.bulletById.get(id);
      if (!b) {
        b = new Bullet(this, x, y, angle, WEAPONS[wk] || WEAPONS.rifle, { team: 0 }, 1);
        b.id = id;
        b.x = x; b.y = y;
        b.px = px; b.py = py;
        b.tx = x; b.ty = y;
        this.bulletById.set(id, b);
        this.bullets.push(b);
      }
      b.tx = x; b.ty = y;
      b.angle = angle;
      b.weapon = WEAPONS[wk] || b.weapon;
      b.color = b.weapon.tracer;
      b.width = b.weapon.key === 'sniper' ? 2 : b.weapon.key === 'smg' ? 1.2 : 1.5;
      b.rangeLeft = 9999;
    }
    this.bullets = this.bullets.filter((b) => bseen.has(b.id));
    for (const id of [...this.bulletById.keys()]) if (!bseen.has(id)) this.bulletById.delete(id);

    /* grenades */
    const gseen = new Set();
    for (const row of snap.grenades || []) {
      const [id, sx, sy, tx, ty, t, team] = row;
      gseen.add(id);
      let g = this.grenadeById.get(id);
      if (!g) {
        g = new Grenade(this, { x: sx, y: sy, team }, tx, ty);
        g.id = id;
        g.sx = sx; g.sy = sy; g.tx = tx; g.ty = ty;
        this.grenadeById.set(id, g);
        this.grenades.push(g);
      }
      g.sx = sx; g.sy = sy; g.tx = tx; g.ty = ty;
      g.team = team;
      g.t = Math.max(g.t, t);
    }
    this.grenades = this.grenades.filter((g) => gseen.has(g.id));
    for (const id of [...this.grenadeById.keys()]) if (!gseen.has(id)) this.grenadeById.delete(id);

    /* corpses & decals */
    this.corpses = (snap.corpses || []).map((c) => ({
      x: c[0], y: c[1], angle: c[2], team: c[3], t: c[4], phase: c[5],
    }));
    this.decals = (snap.decals || []).map((d) => ({
      x: d[0], y: d[1], r: d[2], t: d[3], burn: !!d[4], tone: d[5],
    }));

    if (snap.events && snap.events.length) this.handleEvents(snap.events);
  }

  handleEvents(events) {
    for (const e of events) {
      if (e.to && e.to !== this.clientId) continue;
      switch (e.k) {
        case 'shot': {
          const w = WEAPONS[e.w];
          if (!w) break;
          const mine = !!e.n && e.n === this.clientId;
          this.audio.shoot(w.sound, e.x, e.y, mine);
          if (mine) this.camera.shake = Math.min(14, this.camera.shake + (w.key === 'sniper' ? 5 : 1.8));
          if (this.withinView(e.x, e.y, 1000)) {
            this.muzzleFx(e.x + Math.cos(e.a) * 19, e.y + Math.sin(e.a) * 19, e.a, w);
          }
          break;
        }
        case 'impact':
          if (this.withinView(e.x, e.y, 900)) this.impact(e.x, e.y, e.a, WEAPONS.rifle);
          break;
        case 'blood':
          if (this.withinView(e.x, e.y, 900)) this.bloodFx(e.x, e.y, e.dir, 3);
          break;
        case 'boom': {
          this.audio.explosion(e.x, e.y, e.p);
          if (this.withinView(e.x, e.y, 1400)) {
            this.explosionFx(e.x, e.y, 165 * e.p);
            this.rings.push({ x: e.x, y: e.y, r: 12, max: 165 * e.p * 1.25, t: 0, dur: 0.55 });
          }
          const d = dist(e.x, e.y, this.camera.x, this.camera.y);
          this.camera.shake = Math.min(26, this.camera.shake + clamp(1 - d / 1400, 0, 1) * 18);
          break;
        }
        case 'death':
          this.audio.death(e.x, e.y);
          break;
        case 'hit':
        case 'kill':
          this.hitmarker = 0.22;
          this.audio.hitmarker();
          break;
        case 'hurt':
          this.damageFlash = Math.min(1, this.damageFlash + 0.55);
          this.damageDir = { a: e.a, t: 1.2 };
          this.camera.shake = Math.min(18, this.camera.shake + 4.5);
          this.audio.playerHurt();
          break;
        case 'reload':
          this.audio.reload(e.x, e.y);
          break;
        case 'grenade':
          this.audio.grenadeThrow();
          break;
        case 'pickup':
          this.audio.pickup();
          break;
        case 'capture': {
          const mine = e.team === this.myTeam;
          this.audio.capture(e.team);
          this.toast(`${e.name} ${mine ? 'SECURED' : 'LOST'}`,
            e.team === 0 ? '#b6d36a' : '#e06a4d', 3);
          break;
        }
        case 'feed':
          this.addFeed(e.text, e.color);
          break;
        case 'toast':
          this.toast(e.text, e.color, 2.2);
          break;
        case 'flag':
          this.addFeed(e.text, '#e8e4cf');
          break;
        case 'roundover':
          this.toast(e.text, e.color, 4);
          break;
        case 'reset':
          this.toast('NEW ROUND — VALLEY RESET', '#d7d5bd', 3.5);
          break;
        default:
          break;
      }
    }
  }

  withinView(x, y, pad) {
    return dist2(x, y, this.camera.x, this.camera.y) < pad * pad;
  }

  /* ---------------- actions ---------------- */

  deploy() {
    if (this.joined) return;
    this.joinBattle();
  }

  restart() {
    this.joinBattle();
  }

  pause() {
    if (this.state !== 'playing' || !this.joined) return;
    this.state = 'paused';
    this.ui.showPause();
    this.sendNeutralInput();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.ui.hidePause();
  }

  sendNeutralInput() {
    if (!this.ws || this.ws.readyState !== 1) return;
    this.pendingActions.clear();
    this.ws.send(JSON.stringify({
      type: 'input', keys: {}, aim: { x: this.mouseWorld.x, y: this.mouseWorld.y },
      fire: false, actions: [],
    }));
  }

  sendInput(dt) {
    if (this.input.consume('KeyR')) this.pendingActions.add('KeyR');
    if (this.input.consume('KeyG')) this.pendingActions.add('KeyG');
    if (this.input.consume('KeyE')) this.pendingActions.add('KeyE');

    this.inputAcc += dt;
    if (this.inputAcc < 1 / 30) return;
    this.inputAcc = 0;
    if (!this.ws || this.ws.readyState !== 1) return;

    const inp = this.input;
    const keys = {
      KeyW: inp.down('KeyW') || inp.down('ArrowUp'),
      KeyS: inp.down('KeyS') || inp.down('ArrowDown'),
      KeyA: inp.down('KeyA') || inp.down('ArrowLeft'),
      KeyD: inp.down('KeyD') || inp.down('ArrowRight'),
      ShiftLeft: inp.down('ShiftLeft') || inp.down('ShiftRight'),
    };
    const actions = [...this.pendingActions];
    this.pendingActions.clear();
    this.ws.send(JSON.stringify({
      type: 'input', keys,
      aim: { x: this.mouseWorld.x, y: this.mouseWorld.y },
      fire: inp.mouse.down, actions,
    }));
  }

  /* ---------------- frame update ---------------- */

  render() {
    Game.prototype.render.call(this);
    if (this.joined && this.state === 'playing' && this.input.down('Tab')) {
      this.ui.drawScoreboard(this.ctx);
    }
  }

  update(dt) {
    this.time += dt;

    this.updateDisplay(dt);
    this.updateParticles(dt);
    this.updateTimers(dt);
    this.updateCamera(dt);

    this.spatial.clear();
    for (const s of this.soldiers) if (s.alive) this.spatial.insert(s, s.x, s.y);

    this.updateNearPickup(dt);

    if (this.joined) {
      if (this.state === 'playing') this.sendInput(dt);
    }
    if (this.deathVisible && this.selfData) this.ui.updateDeath(this.selfData.respawn);

    this.ui.drawMinimap();
    this.audio.update(dt, this.state === 'playing' && this.joined);
    this.ui.updateDamage(this.damageFlash, this.player);
  }

  updateDisplay(dt) {
    const k = clamp(dt * 16, 0, 1);
    for (const s of this.soldiers) {
      if (s.tx !== undefined) {
        s.x += (s.tx - s.x) * k;
        s.y += (s.ty - s.y) * k;
      }
      s.muzzle = Math.max(0, s.muzzle - dt * 14);
      s.hitFlash = Math.max(0, s.hitFlash - dt * 6);
      if (s.moving) s.walkPhase += dt * 10;
    }
    for (const b of this.bullets) {
      b.x += (b.tx - b.x) * clamp(dt * 26, 0, 1);
      b.y += (b.ty - b.y) * clamp(dt * 26, 0, 1);
      const tl = b.weapon.len * 2;
      b.px = b.x - Math.cos(b.angle) * tl;
      b.py = b.y - Math.sin(b.angle) * tl;
      b.rangeLeft = 9999;
    }
    for (const g of this.grenades) {
      if (g.t < 1) g.t = Math.min(1, g.t + dt / g.dur);
      g.spin += dt * 13;
    }
  }

  updateNearPickup(dt) {
    for (const p of this.world.pickups) p.bob += dt * 2.2;
    this.nearPickup = null;
    if (!this.player || !this.player.alive) return;
    const sx = this.selfData && this.selfData.alive ? this.selfData.x : this.player.x;
    const sy = this.selfData && this.selfData.alive ? this.selfData.y : this.player.y;
    let best = 82 * 82;
    for (const p of this.world.pickups) {
      if (!p.active) continue;
      const d2 = dist2(sx, sy, p.x, p.y);
      if (d2 < best) { best = d2; this.nearPickup = p; }
    }
  }
}

/* inherit rendering + helpers from the single-player Game */
for (const key of Object.getOwnPropertyNames(Game.prototype)) {
  if (key === 'constructor') continue;
  if (Object.prototype.hasOwnProperty.call(NetGame.prototype, key)) continue;
  Object.defineProperty(NetGame.prototype, key,
    Object.getOwnPropertyDescriptor(Game.prototype, key));
}

window.NetGame = NetGame;
