'use strict';

/* ============================================================
   RUNNING FIRE — game state, combat, capture flow
   ============================================================ */

const DIFFS = {
  easy: {
    key: 'easy', label: 'RECRUIT',
    aiDamage: 0.58, aiSpread: 1.5, aiReaction: 1.5, aiSpeed: 0.9,
    spawnMul: 1.35, teamCap: 22, playerHeal: 1,
  },
  normal: {
    key: 'normal', label: 'VETERAN',
    aiDamage: 1, aiSpread: 1, aiReaction: 1, aiSpeed: 1,
    spawnMul: 1, teamCap: 27, playerHeal: 1,
  },
  hard: {
    key: 'hard', label: 'ELITE',
    aiDamage: 1.4, aiSpread: 0.75, aiReaction: 0.62, aiSpeed: 1.06,
    spawnMul: 0.78, teamCap: 31, playerHeal: 1,
  },
};

const PICKUP_INFO = {
  smg: { name: 'MP5 SMG', tint: '#c9d48c' },
  sniper: { name: 'M24 DMR', tint: '#e8d59a' },
  medkit: { name: 'FIELD MEDKIT', tint: '#e08a7a' },
  grenades: { name: '2× FRAG GRENADES', tint: '#b6d36a' },
};

class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.view = { w: 1280, h: 720, dpr: 1 };
    this.world = buildWorld(20241207);
    this.audio = new AudioSystem(this);
    this.input = new Input(this);

    this.diffKey = 'normal';
    this.diff = DIFFS.normal;
    this.state = 'menu';
    this.time = 0;
    this.frontVersion = 1;

    this.soldiers = [];
    this.bullets = [];
    this.grenades = [];
    this.particles = [];
    this.rings = [];
    this.corpses = [];
    this.decals = [];
    this.feed = [];
    this.toasts = [];
    this.pathQueue = [];
    this.spatial = new SpatialHash(90);

    this.player = null;
    this.stats = { kills: 0, deaths: 0, captures: 0, score: 0, shots: 0, hits: 0 };
    this.hitmarker = 0;
    this.damageFlash = 0;
    this.damageDir = null;
    this.nearPickup = null;
    this.lastHurt = -99;

    this.camera = { x: 2400, y: 1500, zoom: 0.8, baseZoom: 0.8, userZoom: 1, shake: 0, shakeX: 0, shakeY: 0 };
    this.mouseWorld = { x: 2400, y: 1500 };
    this.attractTimer = 0;
    this.attractBase = 3;
    this.deathTimer = 0;
    this.resultWin = false;
    this.lastFrame = 0;
    this.acc = 0;
    this.running = false;
    this.net = null;

    this.resize();
    this.ui = new UI(this);
    this.beginAttract();
    this.ui.showMenu();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('blur', () => { if (this.state === 'playing') this.pause(); });
  }

  /* ---------------- lifecycle ---------------- */

  emit(ev) {
    if (!this.net) return;
    this.net.events.push(ev);
    if (this.net.events.length > 600) this.net.events.shift();
  }

  start() {
    this.lastFrame = performance.now();
    this.running = true;
    const loop = (ts) => {
      if (!this.running) return;
      let dt = (ts - this.lastFrame) / 1000;
      this.lastFrame = ts;
      if (dt > 0.06) dt = 0.06;
      if (dt < 0) dt = 0;
      this.acc = dt;
      this.update(dt);
      this.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.view.w = w; this.view.h = h; this.view.dpr = dpr;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.input && this.input.onResize && this.input.onResize();
  }

  resetMatch() {
    this.soldiers.length = 0;
    this.bullets.length = 0;
    this.grenades.length = 0;
    this.particles.length = 0;
    this.rings.length = 0;
    this.corpses.length = 0;
    this.decals.length = 0;
    this.feed.length = 0;
    this.toasts.length = 0;
    this.pathQueue.length = 0;
    this.player = null;
    this.nearPickup = null;
    this.stats = { kills: 0, deaths: 0, captures: 0, score: 0, shots: 0, hits: 0 };
    this.hitmarker = 0;
    this.damageFlash = 0;
    this.damageDir = null;
    this.deathTimer = 0;
    this.frontVersion++;
    this.attractTimer = 0;
    this.attractBase = 3;

    for (const base of this.world.bases) {
      base.owner = base.startOwner;
      base.capTeam = -1;
      base.capProgress = 0;
      base.flash = 0;
      base.underAttack = 0;
      base.garrison = [0, 0];
      base.spawnT = rand(1.5, 5);
    }
    for (const p of this.world.pickups) { p.active = true; p.timer = 0; }

    // opening forces
    for (const base of this.world.bases) {
      if (base.owner < 0) continue;
      const n = 4 + (base.startOwner === 0 && base.order === 0 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        this.spawnSoldier(base.owner, base, i < 2 ? 'defend' : 'attack');
      }
    }
    for (const team of [0, 1]) {
      const front = this.getDefendBase(team);
      if (!front) continue;
      for (let i = 0; i < 3; i++) this.spawnSoldier(team, front, 'attack');
    }
  }

  beginAttract() {
    this.state = 'menu';
    this.resetMatch();
    this.player = null;
    const b = this.world.bases[this.attractBase];
    this.camera.x = b.x;
    this.camera.y = b.y;
    this.camera.zoom = this.camera.baseZoom * 0.9;
  }

  deploy() {
    this.audio.init();
    this.audio.uiClick();
    this.diff = DIFFS[this.ui.selectedDiff] || DIFFS.normal;
    this.diffKey = this.diff.key;
    this.resetMatch();
    this.spawnPlayer();
    this.state = 'playing';
    this.ui.hideMenu();
    this.ui.hidePause();
    this.ui.hideResult();
    this.ui.hideDeath();
    this.ui.showGameUI();
    this.toast('OPERATION: VALLEY CROSSING', '#d7d5bd', 4);
    this.addFeed('DEPLOYED — RIVERSIDE FRONT', '#b6d36a');
  }

  spawnPlayer() {
    const base = this.getDefendBase(0) || this.world.bases.find((b) => b.owner === 0) || this.world.bases[0];
    const pt = this.pickSpawnPoint(base, 30, Math.min(130, base.r * 0.6)) || { x: base.x, y: base.y };
    this.player = new Soldier(this, 0, pt.x, pt.y, { isPlayer: true, weapon: 'rifle', invuln: 2.5 });
    this.player.grenades = 3;
    this.soldiers.push(this.player);
    this.camera.x = pt.x;
    this.camera.y = pt.y;
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.ui.showPause();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.ui.hidePause();
  }

  restart() {
    this.deploy();
  }

  endGame(win) {
    if (this.state === 'over') return;
    this.state = 'over';
    this.resultWin = win;
    if (win) this.stats.score += 1000;
    this.ui.showResult(win);
    this.ui.hideDeath();
    this.audio.capture(win ? 0 : 1);
  }

  /* ---------------- helpers ---------------- */

  getFrontline(team) {
    const bases = this.world.bases;
    if (team === 0) {
      for (let i = 0; i < bases.length; i++) if (bases[i].owner !== 0) return bases[i];
    } else {
      for (let i = bases.length - 1; i >= 0; i--) if (bases[i].owner !== 1) return bases[i];
    }
    return null;
  }

  getDefendBase(team) {
    const bases = this.world.bases;
    if (team === 0) {
      for (let i = bases.length - 1; i >= 0; i--) if (bases[i].owner === 0) return bases[i];
    } else {
      for (let i = 0; i < bases.length; i++) if (bases[i].owner === 1) return bases[i];
    }
    return null;
  }

  countBases(team) { return this.world.bases.filter((b) => b.owner === team).length; }

  losClear(x1, y1, x2, y2) { return this.world.obstacleIndex.lineClear(x1, y1, x2, y2); }

  isFreePoint(x, y, pad = 0) {
    if (x < 60 || y < 60 || x > this.world.w - 60 || y > this.world.h - 60) return false;
    return !this.world.nav.isBlockedAt(x, y);
  }

  moveClearAt(x, y, r) {
    let clear = true;
    this.world.obstacleIndex.nearCircle(x, y, r, (o) => {
      if (!clear || !o.moveBlock) return;
      if (o.shape === 'circle') {
        if (dist2(x, y, o.x, o.y) < (r + o.r) * (r + o.r)) clear = false;
      } else if (circleRectOverlap(x, y, r, o.x, o.y, o.w, o.h)) {
        clear = false;
      }
    });
    return clear;
  }

  pickBaseSpot(base, soldier) {
    for (let i = 0; i < 18; i++) {
      const a = rand(0, TAU), r = rand(base.r * 0.12, base.r * 0.66);
      const x = base.x + Math.cos(a) * r;
      const y = base.y + Math.sin(a) * r;
      if (this.isFreePoint(x, y)) return { x, y };
    }
    return { x: base.x, y: base.y };
  }

  pickSpawnPoint(base, minR, maxR) {
    let best = null, bestScore = -1;
    for (let i = 0; i < 30; i++) {
      const a = rand(0, TAU), r = rand(minR, maxR);
      const x = base.x + Math.cos(a) * r;
      const y = base.y + Math.sin(a) * r;
      if (!this.isFreePoint(x, y)) continue;
      let nearest = 9999;
      for (const s of this.soldiers) {
        if (s.alive && s.team !== base.owner) nearest = Math.min(nearest, dist(x, y, s.x, s.y));
      }
      if (nearest > 240) return { x, y };
      const score = Math.min(nearest, 600) + rand(0, 25);
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
    if (best) return best;
    return this.isFreePoint(base.x, base.y) ? { x: base.x, y: base.y } : null;
  }

  spawnSoldier(team, base, role, opts = {}) {
    if (!base) return null;
    const pt = this.pickSpawnPoint(base, 26, Math.min(150, base.r * 0.85));
    if (!pt) return null;
    let weapon = 'rifle';
    const roll = Math.random();
    const snipers = this.soldiers.filter((s) => s.alive && s.team === team && s.weapon.key === 'sniper').length;
    if (roll < 0.24) weapon = 'smg';
    else if (roll < 0.32 && snipers < 3) weapon = 'sniper';
    const s = new Soldier(this, team, pt.x, pt.y, {
      weapon: opts.weapon || weapon,
      role: role || (chance(0.3) ? 'defend' : 'attack'),
      invuln: opts.invuln !== undefined ? opts.invuln : 0.9,
      human: opts.human,
      netId: opts.netId,
      name: opts.name,
    });
    if (opts.human) {
      s.ctrl = opts.ctrl || null;
      s.grenades = 3;
    }
    s.assignObjective(this);
    this.soldiers.push(s);
    return s;
  }

  /* ---------------- path requests ---------------- */

  requestPath(s, x, y) {
    if (s._pathQueued || this.pathQueue.length > 50) return;
    s._pathQueued = true;
    this.pathQueue.push({ s, x, y });
  }

  processPaths() {
    let n = 0;
    while (this.pathQueue.length && n < 5) {
      const req = this.pathQueue.shift();
      n++;
      const s = req.s;
      s._pathQueued = false;
      if (!s.alive) continue;
      const path = this.world.nav.findPath(s.x, s.y, req.x, req.y);
      if (path && path.length > 1) {
        s.path = path;
        s.pathI = 1;
      } else {
        s.path = null;
        s.pathT = rand(0.7, 1.5);
      }
    }
  }

  /* ---------------- combat ---------------- */

  spawnBullet(shooter, angle, spread, isAI) {
    const w = shooter.weapon;
    const ox = shooter.x + Math.cos(angle) * 19;
    const oy = shooter.y + Math.sin(angle) * 19;
    const b = new Bullet(this, ox, oy, angle, w, shooter, isAI ? this.diff.aiDamage : 1);
    this.bullets.push(b);
    this.muzzleFx(ox, oy, angle, w);
    return b;
  }

  hitSoldier(s, dmg, bullet) {
    if (!s.alive || s.invuln > 0) return;
    s.hp -= dmg;
    s.hitFlash = 1;
    const dir = bullet ? Math.atan2(s.y - bullet.y, s.x - bullet.x) : rand(0, TAU);
    this.bloodFx(s.x, s.y, dir, 3);
    if (this.net) this.emit({ k: 'blood', x: s.x, y: s.y, dir });
    if (chance(0.5)) this.audio.hitFlesh(s.x, s.y);

    const owner = bullet && bullet.owner;
    if (owner && owner !== s && owner.team !== s.team) {
      if (owner.isPlayer) {
        this.stats.hits++;
        this.hitmarker = 0.22;
        this.audio.hitmarker();
      } else if (owner.human) {
        if (owner.stats) owner.stats.hits++;
        if (this.net) this.emit({ k: 'hit', to: owner.netId });
      }
    }
    if (s.isPlayer) {
      this.damageFlash = Math.min(1, this.damageFlash + 0.55);
      this.camera.shake = Math.min(18, this.camera.shake + 4.5);
      this.damageDir = { a: dir, t: 1.2 };
      this.lastHurt = this.time;
      this.audio.playerHurt();
    }
    if (s.human && this.net) {
      this.emit({ k: 'hurt', to: s.netId, a: dir });
    }
    if (s.hp <= 0) {
      s.hp = 0;
      this.killSoldier(s, bullet);
    }
  }

  killSoldier(s, bullet) {
    if (!s.alive) return;
    s.alive = false;
    s.deadT = 0;
    s.vx = 0; s.vy = 0;
    this.corpses.push({
      x: s.x, y: s.y, angle: s.angle, team: s.team,
      t: 0, phase: rand(0, TAU), isPlayer: s.isPlayer,
    });
    if (this.corpses.length > 40) this.corpses.shift();
    this.bloodPool(s.x, s.y, s.team);
    this.audio.death(s.x, s.y);
    this.damageDecal(s.x, s.y, s.team);
    if (this.net) this.emit({ k: 'death', x: s.x, y: s.y, team: s.team, name: s.human ? s.name : null });

    if (s.isPlayer) {
      this.stats.deaths++;
      this.ui.setPlayerDead();
      this.onPlayerKilled();
      return;
    }

    if (s.human) {
      if (s.stats) s.stats.deaths++;
      s.respawnT = 4.5;
      if (this.net) {
        this.emit({ k: 'feed', text: `${s.name || 'SOLDIER'} DOWN`, color: '#e06a4d' });
      }
    }

    const killer = bullet && bullet.owner;
    if (killer && killer !== s && (killer.isPlayer || killer.human)) {
      if (killer.isPlayer) {
        this.stats.kills++;
        this.stats.score += 100;
        this.addFeed(`YOU ▸ HOSTILE ELIMINATED  +100`, '#dce9b8');
      } else if (killer.human) {
        if (killer.stats) { killer.stats.kills++; killer.stats.score += 100; }
        if (this.net) {
          this.emit({ k: 'kill', to: killer.netId });
          this.emit({ k: 'feed', text: `${killer.name || 'SOLDIER'} ▸ HOSTILE DOWN +100`, color: '#dce9b8' });
        }
      }
    }
  }

  onPlayerKilled() {
    this.state = 'dead';
    this.deathTimer = 4.5;
    this.ui.showDeath(4.5);
    if (this.countBases(0) === 0) {
      this.endGame(false);
      return;
    }
    this.addFeed('SIGNAL LOST — REDEPLOYING', '#e06a4d');
  }

  respawnPlayer() {
    const base = this.getDefendBase(0) || this.world.bases.find((b) => b.owner === 0);
    if (!base) { this.endGame(false); return; }
    const pt = this.pickSpawnPoint(base, 24, Math.min(120, base.r * 0.55)) || { x: base.x, y: base.y };
    this.player = new Soldier(this, 0, pt.x, pt.y, { isPlayer: true, weapon: 'rifle', invuln: 2.5 });
    this.player.grenades = 2;
    this.soldiers.push(this.player);
    this.state = 'playing';
    this.deathTimer = 0;
    this.ui.hideDeath();
    this.camera.x = pt.x;
    this.camera.y = pt.y;
    this.toast('REDEPLOYED', '#b6d36a', 2);
  }

  explode(x, y, team, owner, power = 1) {
    const radius = 165 * power;
    this.audio.explosion(x, y, power);
    const dc = dist(x, y, this.camera.x, this.camera.y);
    this.camera.shake = Math.min(26, this.camera.shake + clamp(1 - dc / 1400, 0, 1) * 18);
    this.rings.push({ x, y, r: 12, max: radius * 1.25, t: 0, dur: 0.55 });
    this.explosionFx(x, y, radius);
    if (this.net) this.emit({ k: 'boom', x, y, p: power });

    for (const s of this.soldiers) {
      if (!s.alive || s.team === team) continue;
      const d = dist(x, y, s.x, s.y);
      if (d > radius) continue;
      let dmg = (72 + 46 * power) * (1 - d / radius);
      if (!this.losClear(x, y, s.x, s.y)) dmg *= 0.35;
      this.hitSoldier(s, dmg, { owner, team, x, y });
    }
  }

  throwGrenade(owner, tx, ty) {
    this.grenades.push(new Grenade(this, owner, tx, ty));
    this.audio.grenadeThrow();
    if (this.net) this.emit({ k: 'grenade', x: owner.x, y: owner.y });
  }

  throwGrenadeFor(s, tx, ty) {
    if (!s || !s.alive || this.state !== 'playing') return;
    if (s.grenadeCd > 0) return;
    if (s.grenades <= 0) {
      if (s.isPlayer) this.toast('NO GRENADES', '#e06a4d', 1.2);
      else if (s.human && this.net) this.emit({ k: 'toast', to: s.netId, text: 'NO GRENADES', color: '#e06a4d' });
      return;
    }
    const d = dist(s.x, s.y, tx, ty);
    if (d < 90) {
      const a = Math.atan2(ty - s.y, tx - s.x);
      tx = s.x + Math.cos(a) * 90; ty = s.y + Math.sin(a) * 90;
    } else if (d > 560) {
      tx = s.x + ((tx - s.x) / d) * 560;
      ty = s.y + ((ty - s.y) / d) * 560;
    }
    s.grenades--;
    s.grenadeCd = 0.8;
    this.throwGrenade(s, tx, ty);
  }

  throwPlayerGrenade() {
    const p = this.player;
    if (!p || !this.input) return;
    this.throwGrenadeFor(p, this.mouseWorld.x, this.mouseWorld.y);
  }

  interactFor(s) {
    if (!s || !s.alive || this.state !== 'playing') return null;
    let near = null, bestD = (this.net ? 120 : 82) * (this.net ? 120 : 82);
    for (const q of this.world.pickups) {
      if (!q.active) continue;
      const d2 = dist2(s.x, s.y, q.x, q.y);
      if (d2 < bestD) { bestD = d2; near = q; }
    }
    if (!near) return null;
    const info = PICKUP_INFO[near.type];
    if (near.type === 'medkit') {
      if (s.hp >= s.maxHp) {
        if (s.isPlayer) this.toast('HEALTH ALREADY FULL', '#c7c8b5', 1.2);
        else if (s.human && this.net) this.emit({ k: 'toast', to: s.netId, text: 'HEALTH ALREADY FULL', color: '#c7c8b5' });
        return null;
      }
      s.hp = Math.min(s.maxHp, s.hp + 65);
      this.audio.pickup();
      if (s.isPlayer) this.toast('+65 HEALTH', '#e08a7a', 1.6);
      else if (s.human && this.net) this.emit({ k: 'toast', to: s.netId, text: '+65 HEALTH', color: '#e08a7a' });
    } else if (near.type === 'grenades') {
      s.grenades = Math.min(4, s.grenades + 2);
      this.audio.pickup();
      if (s.isPlayer) this.toast('+2 FRAG GRENADES', '#b6d36a', 1.6);
      else if (s.human && this.net) this.emit({ k: 'toast', to: s.netId, text: '+2 FRAG GRENADES', color: '#b6d36a' });
    } else {
      s.weapon = WEAPONS[near.type];
      s.mag = s.weapon.mag;
      s.reloadT = 0;
      s.heat = 0;
      this.audio.pickup();
      if (s.isPlayer) this.toast(`${info.name} ACQUIRED`, '#dce9b8', 1.6);
      else if (s.human && this.net) this.emit({ k: 'toast', to: s.netId, text: `${info.name} ACQUIRED`, color: '#dce9b8' });
    }
    near.active = false;
    near.timer = rand(38, 55);
    if (s === this.player) this.nearPickup = null;
    if (this.net) this.emit({ k: 'pickup', x: s.x, y: s.y });
    return near;
  }

  interactPlayer() {
    this.interactFor(this.player);
  }

  /* ---------------- capture ---------------- */

  captureBase(base, team) {
    base.owner = team;
    base.capTeam = -1;
    base.capProgress = 0;
    base.flash = 1;
    base.spawnT = rand(1, 3);
    this.frontVersion++;

    const win = team === 0;
    const name = base.name;
    this.toast(`${name} ${win ? 'SECURED' : 'LOST'}`, win ? '#b6d36a' : '#e06a4d', 3);
    this.addFeed(`FLAG ${win ? 'CAPTURED' : 'LOST'} — ${name}`, win ? '#b6d36a' : '#e06a4d');
    this.audio.capture(win ? 0 : 1);

    const p = this.player;
    if (win && p && p.alive && dist2(p.x, p.y, base.x, base.y) < base.r * base.r) {
      this.stats.captures++;
      this.stats.score += 250;
      this.addFeed('YOU ▸ FLAG SECURED  +250', '#e8e4cf');
    }
    for (const s of this.soldiers) {
      if (!s.human || !s.alive || s.team !== team) continue;
      if (dist2(s.x, s.y, base.x, base.y) >= base.r * base.r) continue;
      if (s.stats) { s.stats.captures++; s.stats.score += 250; }
      if (this.net) {
        this.emit({ k: 'flag', to: s.netId, text: 'YOU ▸ FLAG SECURED  +250' });
      }
    }
    if (this.net) this.emit({ k: 'capture', team, name: base.short });
    for (const s of this.soldiers) {
      if (s.alive) { s.frontVersion = -1; s.holdSpot = null; }
    }

    if (this.state !== 'menu') {
      if (this.countBases(1) === 0) this.endGame(true);
      else if (this.countBases(0) === 0) this.endGame(false);
    }
  }

  updateBases(dt) {
    for (const base of this.world.bases) {
      let g0 = 0, g1 = 0;
      for (const s of this.soldiers) {
        if (!s.alive) continue;
        if (dist2(s.x, s.y, base.x, base.y) < base.r * base.r) {
          if (s.team === 0) g0++; else g1++;
        }
      }
      base.garrison[0] = g0;
      base.garrison[1] = g1;
      base.flash = Math.max(0, base.flash - dt * 0.7);

      let capturing = -1, delta = 0;
      if (g0 > g1) { capturing = 0; delta = g0 - g1; }
      else if (g1 > g0) { capturing = 1; delta = g1 - g0; }
      base.underAttack = capturing >= 0 && capturing !== base.owner ? 1 : 0;

      if (capturing >= 0 && capturing !== base.owner) {
        if (base.capTeam !== capturing) {
          base.capTeam = capturing;
          base.capProgress *= 0.35;
        }
        base.capProgress += dt * (0.035 + Math.min(delta, 4) * 0.026) * (base.owner === -1 ? 1.35 : 1);
        if (base.capProgress >= 1) this.captureBase(base, capturing);
      } else if (base.capTeam !== -1) {
        base.capProgress -= dt * 0.085;
        if (base.capProgress <= 0) {
          base.capProgress = 0;
          base.capTeam = -1;
        }
      }
    }
  }

  /* ---------------- spawning / pickups ---------------- */

  updateSpawning(dt) {
    const counts = [0, 0];
    for (const s of this.soldiers) if (s.alive && !s.isPlayer && !s.human) counts[s.team]++;

    for (const base of this.world.bases) {
      if (base.owner < 0) continue;
      base.spawnT -= dt;
      if (base.spawnT > 0) continue;
      const front = this.getDefendBase(base.owner);
      const isFront = base === front;
      let interval = (isFront ? 7.5 : 13.5) * this.diff.spawnMul * rand(0.85, 1.2);
      if (counts[base.owner] < counts[1 - base.owner] * 0.75) interval *= 0.6;
      if (this.countBases(base.owner) < this.countBases(1 - base.owner)) interval *= 0.85;
      base.spawnT = interval;
      if (counts[base.owner] >= this.diff.teamCap) continue;
      const n = isFront ? 2 : 1;
      for (let i = 0; i < n; i++) {
        if (counts[base.owner] >= this.diff.teamCap) break;
        const role = isFront && chance(0.42) ? 'defend' : 'attack';
        if (this.spawnSoldier(base.owner, base, role)) counts[base.owner]++;
      }
    }
  }

  updatePickups(dt) {
    this.nearPickup = null;
    let bestD = 82 * 82;
    for (const p of this.world.pickups) {
      p.bob += dt * 2.2;
      if (!p.active) {
        p.timer -= dt;
        if (p.timer <= 0) p.active = true;
        continue;
      }
      const pl = this.player;
      if (pl && pl.alive) {
        const d2v = dist2(pl.x, pl.y, p.x, p.y);
        if (d2v < bestD) { bestD = d2v; this.nearPickup = p; }
      }
    }
  }

  /* ---------------- effects ---------------- */

  addParticle(p) {
    if (this.particles.length > 850) return;
    p.t = 0;
    this.particles.push(p);
  }

  muzzleFx(x, y, a, w) {
    for (let i = 0; i < 2; i++) {
      const sa = a + rand(-0.3, 0.3);
      this.addParticle({
        type: 'spark', x, y, vx: Math.cos(sa) * rand(120, 420), vy: Math.sin(sa) * rand(120, 420),
        life: rand(0.04, 0.12), max: 0.12, size: rand(1, 2.4), color: '#ffe6a0',
      });
    }
    this.addParticle({
      type: 'flash', x: x + Math.cos(a) * 4, y: y + Math.sin(a) * 4,
      vx: 0, vy: 0, life: 0.055, max: 0.055, size: w.key === 'sniper' ? 17 : 11, color: '#ffe9b0',
    });
    if (chance(0.35)) {
      this.addParticle({
        type: 'smoke', x, y, vx: Math.cos(a) * 24 + rand(-8, 8), vy: Math.sin(a) * 24 + rand(-8, 8),
        life: rand(0.4, 0.8), max: 0.8, size: rand(3, 6), color: '#cfc9b2',
      });
    }
  }

  bloodFx(x, y, dir, n) {
    for (let i = 0; i < n; i++) {
      const a = dir + rand(-0.9, 0.9);
      this.addParticle({
        type: 'blood', x, y, vx: Math.cos(a) * rand(30, 150), vy: Math.sin(a) * rand(30, 150),
        life: rand(0.25, 0.55), max: 0.55, size: rand(1.4, 3.2), color: '#6e1f1c',
      });
    }
  }

  bloodPool(x, y, team) {
    for (let i = 0; i < 3; i++) {
      this.addParticle({
        type: 'blood', x: x + rand(-10, 10), y: y + rand(-10, 10),
        vx: rand(-20, 20), vy: rand(-20, 20),
        life: rand(0.6, 1.2), max: 1.2, size: rand(3, 7),
        color: TEAM_STYLE[team].blood,
      });
    }
  }

  damageDecal(x, y, team) {
    if (this.decals.length > 130) this.decals.shift();
    this.decals.push({ x, y, r: rand(12, 22), t: 0, tone: team === 0 ? 0 : 1 });
  }

  impact(x, y, angle, w) {
    const a = angle + Math.PI;
    for (let i = 0; i < 5; i++) {
      const sa = a + rand(-0.9, 0.9);
      this.addParticle({
        type: 'spark', x, y, vx: Math.cos(sa) * rand(50, 260), vy: Math.sin(sa) * rand(50, 260),
        life: rand(0.08, 0.25), max: 0.25, size: rand(1, 2.2), color: '#ffe1a0',
      });
    }
    for (let i = 0; i < 2; i++) {
      this.addParticle({
        type: 'smoke', x, y, vx: rand(-20, 20), vy: rand(-20, 20),
        life: rand(0.4, 0.9), max: 0.9, size: rand(4, 8), color: '#b9b39d',
      });
    }
    if (this.net) this.emit({ k: 'impact', x, y, a: angle });
  }

  explosionFx(x, y, radius) {
    for (let i = 0; i < 26; i++) {
      const a = rand(0, TAU), sp = rand(60, 420);
      this.addParticle({
        type: 'fire', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: rand(0.15, 0.5), max: 0.5, size: rand(4, 13), color: i % 2 ? '#ffb24e' : '#ff7a3a',
      });
    }
    for (let i = 0; i < 22; i++) {
      const a = rand(0, TAU), sp = rand(20, 180);
      this.addParticle({
        type: 'smoke', x: x + rand(-20, 20), y: y + rand(-20, 20),
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: rand(0.8, 2.1), max: 2.1, size: rand(10, 30), color: i % 3 ? '#4a473c' : '#78705d',
      });
    }
    for (let i = 0; i < 14; i++) {
      const a = rand(0, TAU), sp = rand(150, 520);
      this.addParticle({
        type: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: rand(0.15, 0.45), max: 0.45, size: rand(1, 3), color: '#ffd27a',
      });
    }
    this.decals.push({ x, y, r: rand(24, 38), t: 0, burn: true });
  }

  addFeed(text, color) {
    this.feed.unshift({ text, color: color || '#d8d5c0', t: 0, life: 7 });
    if (this.feed.length > 5) this.feed.pop();
  }

  toast(text, color, life = 2.2) {
    this.toasts.push({ text, color: color || '#e6e2cf', t: 0, life });
    if (this.toasts.length > 3) this.toasts.shift();
  }

  /* ---------------- update ---------------- */

  update(dt) {
    this.time += dt;
    if (this.state === 'paused') {
      this.audio.update(dt, false);
      return;
    }

    this.updateTimers(dt);

    if (this.state === 'over') {
      this.updateCamera(dt);
      this.updateParticles(dt);
      this.ui.drawMinimap();
      this.audio.update(dt, false);
      return;
    }

    this.updateSpawning(dt);

    // spatial hash for AI senses
    this.spatial.clear();
    for (const s of this.soldiers) if (s.alive) this.spatial.insert(s, s.x, s.y);

    for (const s of this.soldiers) {
      if (s.alive) s.update(dt);
    }

    this.processPaths();

    // rebuild for bullet/capture accuracy
    this.spatial.clear();
    for (const s of this.soldiers) if (s.alive) this.spatial.insert(s, s.x, s.y);

    for (const b of this.bullets) if (b.alive) b.update(dt, this);
    for (const gr of this.grenades) if (gr.alive) gr.update(dt);
    this.bullets = this.bullets.filter((b) => b.alive);
    this.grenades = this.grenades.filter((g) => g.alive);

    this.updateBases(dt);
    this.updatePickups(dt);
    this.updateRegen(dt);
    this.updateParticles(dt);
    this.updateCamera(dt);
    this.updateUIState(dt);
    this.ui.drawMinimap();
    this.audio.update(dt, true);

    if (this.state === 'dead') {
      this.deathTimer -= dt;
      this.ui.updateDeath(this.deathTimer);
      if (this.deathTimer <= 0) this.respawnPlayer();
    }

    this.soldiers = this.soldiers.filter((s) => s.alive || s === this.player || s.human);
  }

  updateTimers(dt) {
    this.hitmarker = Math.max(0, this.hitmarker - dt);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.5);
    if (this.damageDir) {
      this.damageDir.t -= dt;
      if (this.damageDir.t <= 0) this.damageDir = null;
    }
    for (const f of this.feed) f.t += dt;
    this.feed = this.feed.filter((f) => f.t < f.life);
    for (const t of this.toasts) t.t += dt;
    this.toasts = this.toasts.filter((t) => t.t < t.life);
  }

  updateRegen(dt) {
    const p = this.player;
    if (!p || !p.alive || this.state !== 'playing') return;
    if (this.time - this.lastHurt < 4.5 || p.hp >= p.maxHp) return;
    p.hp = Math.min(p.maxHp, p.hp + dt * 6.5);
  }

  updateUIState(dt) {
    this.ui.updateDamage(this.damageFlash, this.player);
  }

  updateParticles(dt) {
    for (const p of this.particles) {
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const drag = Math.pow(p.type === 'spark' || p.type === 'fire' ? 0.93 : 0.96, dt * 60);
      p.vx *= drag; p.vy *= drag;
      if (p.type === 'smoke') p.size += dt * 9;
      if (p.type === 'fire') p.size *= Math.pow(0.94, dt * 60);
    }
    this.particles = this.particles.filter((p) => p.t < p.life);
    for (const r of this.rings) { r.t += dt; r.r = lerp(12, r.max, clamp(r.t / r.dur, 0, 1)); }
    this.rings = this.rings.filter((r) => r.t < r.dur);
    for (const c of this.corpses) c.t += dt;
    this.corpses = this.corpses.filter((c) => c.t < 26);
    for (const d of this.decals) d.t += dt;
  }

  updateCamera(dt) {
    const c = this.camera;
    const targetBaseZoom = clamp(Math.max(this.view.w / 1960, this.view.h / 1150), 0.5, 1.4);
    c.baseZoom = c.baseZoom ? damp(c.baseZoom, targetBaseZoom, 4, dt) : targetBaseZoom;
    const menuFactor = this.state === 'menu' ? 0.82 : 1;
    const targetZoom = clamp(c.baseZoom * c.userZoom * menuFactor, 0.42, 2);
    c.zoom = damp(c.zoom, targetZoom, 7, dt);

    let tx, ty;
    if (this.state === 'menu') {
      this.attractTimer -= dt;
      if (this.attractTimer <= 0) {
        this.attractTimer = rand(6, 11);
        this.attractBase = (this.attractBase + 1) % this.world.bases.length;
        const b = this.world.bases[this.attractBase];
        if (b.owner === 0) this.attractBase = (this.attractBase + 1) % this.world.bases.length;
      }
      const b = this.world.bases[this.attractBase];
      tx = b.x + Math.sin(this.time * 0.23) * 110;
      ty = b.y + Math.cos(this.time * 0.19) * 80;
    } else if (this.player) {
      const p = this.player;
      let lx = (this.mouseWorld.x - p.x) * 0.15;
      let ly = (this.mouseWorld.y - p.y) * 0.15;
      const l = Math.hypot(lx, ly);
      if (l > 80) { lx = (lx / l) * 80; ly = (ly / l) * 80; }
      tx = p.x + lx; ty = p.y + ly;
    } else {
      tx = this.world.w / 2; ty = this.world.h / 2;
    }
    const lambda = this.state === 'menu' ? 1.1 : 6;
    c.x = damp(c.x, tx, lambda, dt);
    c.y = damp(c.y, ty, lambda, dt);

    const hw = this.view.w / (2 * c.zoom), hh = this.view.h / (2 * c.zoom);
    c.x = this.world.w > hw * 2 ? clamp(c.x, hw, this.world.w - hw) : this.world.w / 2;
    c.y = this.world.h > hh * 2 ? clamp(c.y, hh, this.world.h - hh) : this.world.h / 2;

    c.shake = Math.max(0, c.shake - dt * (14 + c.shake * 2.4));
    c.shakeX = rand(-c.shake, c.shake);
    c.shakeY = rand(-c.shake, c.shake);

    if (this.input) {
      const m = this.input.mouse;
      this.mouseWorld.x = c.x + (m.x - this.view.w / 2) / c.zoom;
      this.mouseWorld.y = c.y + (m.y - this.view.h / 2) / c.zoom;
    }
    this.mouseWorld.x = clamp(this.mouseWorld.x, 0, this.world.w);
    this.mouseWorld.y = clamp(this.mouseWorld.y, 0, this.world.h);
  }
}
