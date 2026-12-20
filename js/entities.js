'use strict';

/* ============================================================
   RUNNING FIRE — weapons, soldiers, AI
   ============================================================ */

const WEAPONS = {
  rifle: {
    key: 'rifle', name: 'M16A2', short: 'RIFLE', dmg: 24, rpm: 480,
    spread: 0.028, speed: 2200, range: 930, mag: 30, reload: 2.0,
    auto: true, sound: 'rifle', tracer: '#ffe9a8', len: 17,
  },
  smg: {
    key: 'smg', name: 'MP5 SMG', short: 'SMG', dmg: 15, rpm: 790,
    spread: 0.052, speed: 1900, range: 630, mag: 35, reload: 1.6,
    auto: true, sound: 'smg', tracer: '#ffd98a', len: 14,
  },
  sniper: {
    key: 'sniper', name: 'M24 DMR', short: 'DMR', dmg: 82, rpm: 55,
    spread: 0.007, speed: 3000, range: 1500, mag: 5, reload: 3.0,
    auto: false, sound: 'sniper', tracer: '#fff3c8', len: 23,
  },
};

const TEAM_STYLE = [
  { uniform: '#5f7d45', dark: '#40552c', helmet: '#4a6135', vest: '#728f52', accent: '#b6d36a', blood: '#7a2320' },
  { uniform: '#8d5d45', dark: '#653f2d', helmet: '#714731', vest: '#a36e4f', accent: '#e08a64', blood: '#6e1f1c' },
];

let SOLDIER_UID = 0;

class Soldier {
  constructor(game, team, x, y, opts = {}) {
    this.game = game;
    this.id = ++SOLDIER_UID;
    this.team = team;
    this.x = x; this.y = y;
    this.vx = 0; this.vy = 0;
    this.radius = 10;
    this.angle = team === 0 ? 0 : Math.PI;
    this.aimAngle = this.angle;
    this.hp = 100; this.maxHp = 100;
    this.alive = true;
    this.isPlayer = !!opts.isPlayer;
    this.human = !!opts.human;
    this.netId = opts.netId !== undefined ? opts.netId : null;
    this.name = opts.name || null;
    this.ctrl = opts.ctrl || null;
    this.stats = opts.stats || (this.human ? { kills: 0, deaths: 0, captures: 0, score: 0, shots: 0, hits: 0 } : null);
    this.respawnT = 0;
    this.weapon = opts.weapon ? WEAPONS[opts.weapon] : opts.isPlayer ? WEAPONS.rifle : WEAPONS.rifle;
    this.mag = this.weapon.mag;
    this.reloadT = 0; this.fireT = 0;
    this.heat = 0; this.triggerHeld = false;
    this.burst = 0; this.burstPause = 0; this.reaction = 0;
    this.target = null; this.lastSeen = { x, y }; this.lastSeenT = 0;
    this.thinkT = rand(0, 0.25);
    this.objective = null; this.frontVersion = -1;
    this.role = opts.role || (chance(0.28) ? 'defend' : 'attack');
    this.path = null; this.pathI = 0; this.pathT = 0;
    this.holdSpot = null; this.repathT = 0;
    this.moveAng = this.angle; this.moveSpeed = 0;
    this.strafeDir = chance(0.5) ? 1 : -1; this.strafeT = rand(0.5, 1.5);
    this.stuckT = 0; this.lastPX = x; this.lastPY = y;
    this.avoidT = 0; this.avoidAng = this.angle;
    this.moving = false; this.walkPhase = rand(0, TAU);
    this.stamina = 100; this.sprinting = false;
    this.grenades = opts.grenades !== undefined ? opts.grenades : (chance(0.4) ? 1 : 0);
    this.grenadeCd = rand(5, 14);
    this.muzzle = 0; this.hitFlash = 0; this.invuln = opts.invuln || 0;
    this.deadT = 0;
    this.baseSpeed = (opts.isPlayer || opts.human) ? 205 : rand(132, 152);
    this.skill = rand(0.8, 1.25);
    this.shade = rand(0.88, 1.1);
    this.usesSniper = this.weapon.key === 'sniper';
    this.aiState = 'advance';
    this.chatterT = rand(4, 14);
  }

  startReload() {
    if (this.reloadT > 0 || this.mag >= this.weapon.mag) return;
    this.reloadT = this.weapon.reload;
    this.burst = 0;
    this.game.audio.reload(this.x, this.y);
    if (this.human && this.game.net) this.game.emit({ k: 'reload', x: this.x, y: this.y });
  }

  shoot(g, isAI) {
    if (this.reloadT > 0 || this.fireT > 0 || this.mag <= 0) {
      if (this.mag <= 0 && this.reloadT <= 0) this.startReload();
      return false;
    }
    const w = this.weapon;
    this.fireT = 60 / w.rpm;
    this.mag--;
    const diff = g.diff;
    let spread = w.spread * (1 + this.heat * 1.15);
    if (this.moving) spread *= this.sprinting ? 2.2 : 1.55;
    if (isAI) spread *= diff.aiSpread * this.skill;
    else spread *= 0.9;
    const a = this.aimAngle + (Math.random() * 2 - 1) * spread;
    g.spawnBullet(this, a, spread, isAI);
    if (g.net) g.emit({ k: 'shot', x: this.x, y: this.y, a, w: w.key, n: this.netId || 0 });
    this.heat = Math.min(1, this.heat + (isAI ? 0.11 : 0.17));
    this.muzzle = 1;
    g.audio.shoot(w.sound, this.x, this.y, this.isPlayer);
    if (this.isPlayer) {
      g.stats.shots++;
      g.camera.shake = Math.min(14, g.camera.shake + (w.key === 'sniper' ? 5 : 1.8));
    } else if (this.human && this.stats) {
      this.stats.shots++;
    }
    if (this.mag === 0) this.startReload();
    return true;
  }

  /* ---------------- player ---------------- */

  update(dt) {
    if (!this.alive) return;
    this.fireT = Math.max(0, this.fireT - dt);
    this.reaction = Math.max(0, this.reaction - dt);
    this.muzzle = Math.max(0, this.muzzle - dt * 14);
    this.hitFlash = Math.max(0, this.hitFlash - dt * 6);
    this.invuln = Math.max(0, this.invuln - dt);
    this.grenadeCd = Math.max(0, this.grenadeCd - dt);
    this.heat = Math.max(0, this.heat - dt * 2.0);
    this.burstPause = Math.max(0, this.burstPause - dt);
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.mag = this.weapon.mag;
        this.heat = 0;
      }
    }
    if (this.isPlayer || this.ctrl) this.updatePlayer(dt);
    else this.updateAI(dt);
    this.applyPhysics(dt);
  }

  updatePlayer(dt) {
    const g = this.game;
    const inp = this.ctrl || g.input;
    if (!inp) return;
    const aim = this.ctrl ? this.ctrl.aim : g.mouseWorld;
    const active = g.state === 'playing';

    let mx = 0, my = 0;
    if (active) {
      if (inp.down('KeyW') || inp.down('ArrowUp')) my--;
      if (inp.down('KeyS') || inp.down('ArrowDown')) my++;
      if (inp.down('KeyA') || inp.down('ArrowLeft')) mx--;
      if (inp.down('KeyD') || inp.down('ArrowRight')) mx++;
    }
    const len = Math.hypot(mx, my);
    if (len > 0) { mx /= len; my /= len; }

    const wantSprint = inp.down('ShiftLeft') || inp.down('ShiftRight');
    this.sprinting = active && wantSprint && len > 0 && this.stamina > 1;
    this.stamina = clamp(this.stamina + (this.sprinting ? -32 : 24) * dt, 0, 100);
    const speed = this.sprinting ? 300 : this.baseSpeed;
    this.vx = damp(this.vx, mx * speed, 15, dt);
    this.vy = damp(this.vy, my * speed, 15, dt);
    this.moving = len > 0.01;

    if (active) {
      this.aimAngle = Math.atan2(aim.y - this.y, aim.x - this.x);
      this.angle = this.aimAngle;
      if (inp.mouse.down) {
        const blocked = !this.weapon.auto && this.triggerHeld;
        if (!blocked) this.shoot(g, false);
      }
      this.triggerHeld = inp.mouse.down;
      if (inp.consume('KeyR')) this.startReload();
      if (inp.consume('KeyG')) {
        if (this.ctrl) g.throwGrenadeFor(this, aim.x, aim.y);
        else g.throwPlayerGrenade();
      }
      if (inp.consume('KeyE')) {
        if (this.ctrl) g.interactFor(this);
        else g.interactPlayer();
      }
    } else {
      this.triggerHeld = inp.mouse.down;
    }
    if (this.mag === 0 && this.reloadT <= 0) this.startReload();
  }

  /* ---------------- AI ---------------- */

  updateAI(dt) {
    const g = this.game;
    this.thinkT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT = rand(0.13, 0.26);
      this.think();
    }

    const t = this.target;
    let visible = false, distT = 99999;
    if (t && t.alive) {
      distT = dist(this.x, this.y, t.x, t.y);
      if (distT < this.weapon.range * 1.05) {
        visible = g.losClear(this.x, this.y, t.x, t.y);
        if (visible) {
          this.lastSeen.x = t.x;
          this.lastSeen.y = t.y;
          this.lastSeenT = 1.5;
        }
      }
    }
    if (!visible) this.lastSeenT = Math.max(0, this.lastSeenT - dt);

    if (t && t.alive && (visible || this.lastSeenT > 0) && distT < this.weapon.range * 1.1) {
      this.fight(dt, t, visible, distT);
    } else {
      this.target = null;
      this.burst = 0;
      this.advance(dt);
    }

    this.angle = this.aimAngle;
    if (this.reloadT <= 0 && this.mag === 0) this.startReload();
    if (this.reloadT <= 0 && this.mag <= 2 && this.target && this.burstPause <= 0) this.startReload();
  }

  think() {
    const g = this.game;
    if (this.frontVersion !== g.frontVersion) this.assignObjective(g);
    if (this.target && (!this.target.alive || dist(this.x, this.y, this.target.x, this.target.y) > this.weapon.range * 1.35)) {
      this.target = null;
      this.burst = 0;
    }
    if (!this.target || Math.random() < 0.4) this.acquireTarget();
    if (this.objective && this.objective.owner === this.team && this.role === 'attack') {
      this.assignObjective(g);
    }
  }

  acquireTarget() {
    const g = this.game;
    const range = this.weapon.range * 0.92 + 40;
    let best = null, bestScore = 1e9;
    const cur = this.target;
    g.spatial.query(this.x, this.y, range, (s) => {
      if (!s.alive || s.team === this.team) return;
      const d = dist(this.x, this.y, s.x, s.y);
      if (d > range) return;
      let score = d + (s === cur ? -140 : 0) + (s.isPlayer ? -20 : 0);
      if (score < bestScore && g.losClear(this.x, this.y, s.x, s.y)) {
        bestScore = score;
        best = s;
      }
    });
    if (best && best !== this.target) {
      this.target = best;
      this.reaction = g.diff.aiReaction * rand(0.18, 0.55);
      this.burst = 0;
      this.lastSeen.x = best.x; this.lastSeen.y = best.y;
      this.lastSeenT = 1.5;
    } else if (!best && this.target && !this.target.alive) {
      this.target = null;
    }
  }

  fight(dt, t, visible, distT) {
    const g = this.game;
    const w = this.weapon;

    let aimX = visible ? t.x : this.lastSeen.x;
    let aimY = visible ? t.y : this.lastSeen.y;
    if (visible) {
      const lead = Math.min(0.3, distT / w.speed) * 0.8;
      aimX += t.vx * lead;
      aimY += t.vy * lead;
      this.lastSeen.x = t.x; this.lastSeen.y = t.y;
    }
    const aimA = Math.atan2(aimY - this.y, aimX - this.x);
    this.aimAngle = turnToward(this.aimAngle, aimA, 9 * dt);

    const preferred = clamp(w.range * 0.5, 225, 470);
    let moveA = aimA, mul = 0;
    if (!visible) {
      mul = 0.95;
    } else if (distT > preferred + 80) {
      mul = 0.9;
    } else if (distT < 165) {
      moveA = aimA + Math.PI;
      mul = 0.8;
    } else {
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.strafeT = rand(0.7, 2.1); this.strafeDir *= -1; }
      moveA = aimA + Math.PI / 2 * this.strafeDir;
      mul = 0.42;
    }
    if (!visible) this.aimAngle = turnToward(this.aimAngle, aimA, 5 * dt);

    this.moveAng = moveA;
    this.moveSpeed = this.baseSpeed * mul * g.diff.aiSpeed;

    if (visible && this.reaction <= 0 && Math.abs(angleDiff(this.aimAngle, aimA)) < 0.1) {
      if (this.burstPause <= 0 && this.fireT <= 0 && this.reloadT <= 0) {
        if (this.burst <= 0) this.burst = randInt(3, 6);
        if (this.shoot(g, true)) this.burst--;
        if (this.burst <= 0) this.burstPause = rand(0.4, 1.15);
      }
    }

    if (visible && this.grenades > 0 && this.grenadeCd <= 0 && distT > 195 && distT < 430 && Math.random() < 0.016) {
      g.throwGrenade(this, t.x + t.vx * 0.5, t.y + t.vy * 0.5);
      this.grenades--;
      this.grenadeCd = rand(16, 26);
    }
  }

  advance(dt) {
    const g = this.game;
    if (!this.objective) {
      if (g.frontVersion !== this.frontVersion) this.assignObjective(g);
      if (!this.objective) { this.moveSpeed = 0; return; }
    }
    const base = this.objective;
    let tx = base.x, ty = base.y;

    if (this.path) {
      while (this.pathI < this.path.length &&
        dist2(this.x, this.y, this.path[this.pathI].x, this.path[this.pathI].y) < 30 * 30) {
        this.pathI++;
      }
      while (this.pathI + 1 < this.path.length &&
        g.world.nav.walkClear(this.x, this.y, this.path[this.pathI + 1].x, this.path[this.pathI + 1].y)) {
        this.pathI++;
      }
      if (this.pathI < this.path.length) {
        tx = this.path[this.pathI].x;
        ty = this.path[this.pathI].y;
      } else {
        this.path = null;
      }
    } else {
      this.pathT -= dt;
      if (this.pathT <= 0) {
        this.pathT = 1.4;
        g.requestPath(this, base.x, base.y);
      }
    }

    const dB = dist(this.x, this.y, base.x, base.y);
    if (dB < base.r + 30) {
      this.repathT -= dt;
      if (!this.holdSpot || this.repathT <= 0) {
        this.holdSpot = g.pickBaseSpot(base, this);
        this.repathT = rand(7, 14);
      }
      if (this.holdSpot) { tx = this.holdSpot.x; ty = this.holdSpot.y; }
    }

    const d = dist(this.x, this.y, tx, ty);
    if (d < 26 && !this.target) {
      this.moveSpeed = 0;
      this.aimAngle = turnToward(this.aimAngle, base.owner === this.team ? (this.team === 0 ? 0 : Math.PI) : this.aimAngle, 2 * dt);
      return;
    }
    const a = Math.atan2(ty - this.y, tx - this.x);
    this.moveAng = a;
    this.moveSpeed = this.baseSpeed * (d > 260 ? 1.05 : 0.8) * g.diff.aiSpeed;
    this.aimAngle = turnToward(this.aimAngle, a, 4 * dt);
  }

  assignObjective(g) {
    this.frontVersion = g.frontVersion;
    const front = g.getFrontline(this.team);
    const defend = g.getDefendBase(this.team);
    if (!front && !defend) { this.objective = null; return; }
    this.objective = (this.role === 'defend' && defend) ? defend : (front || defend);
    this.path = null;
    this.pathI = 0;
    this.pathT = rand(0.4, 2.2);
    this.holdSpot = null;
    this.repathT = 0;
  }

  /* ---------------- physics / drawing ---------------- */

  avoidSteer(dt) {
    const g = this.game;
    if (this.moveSpeed < 12) { this.avoidT = 0; return; }
    if (this.avoidT > 0) {
      this.avoidT -= dt;
      this.moveAng = this.avoidAng;
      return;
    }
    const probe = 40;
    if (g.moveClearAt(this.x + Math.cos(this.moveAng) * probe, this.y + Math.sin(this.moveAng) * probe, this.radius + 2)) return;
    const offsets = [0.5, -0.5, 1.05, -1.05, 1.6, -1.6, 2.2, -2.2];
    for (const off of offsets) {
      const a = this.moveAng + off;
      if (g.moveClearAt(this.x + Math.cos(a) * probe, this.y + Math.sin(a) * probe, this.radius + 2)) {
        this.avoidAng = a;
        this.avoidT = 0.45;
        this.moveAng = a;
        this.path = null;
        this.pathT = 0.4;
        return;
      }
    }
    this.avoidAng = this.moveAng + Math.PI;
    this.avoidT = 0.6;
    this.moveAng = this.avoidAng;
  }

  applyPhysics(dt) {
    const g = this.game;
    const wasMoving = this.moving;

    if (!this.isPlayer) {
      this.avoidSteer(dt);
      this.vx = damp(this.vx, Math.cos(this.moveAng) * this.moveSpeed, 9, dt);
      this.vy = damp(this.vy, Math.sin(this.moveAng) * this.moveSpeed, 9, dt);
      if (Math.hypot(this.vx, this.vy) > 12) this.moving = true; else this.moving = false;
    }

    // gentle separation from squadmates
    let px = 0, py = 0;
    g.spatial.query(this.x, this.y, 32, (o) => {
      if (o === this || !o.alive) return;
      const dx = this.x - o.x, dy = this.y - o.y;
      const d2v = dx * dx + dy * dy;
      const min = 27;
      if (d2v > 0.01 && d2v < min * min) {
        const d = Math.sqrt(d2v);
        px += (dx / d) * (min - d);
        py += (dy / d) * (min - d);
      }
    });
    this.vx += px * 9 * dt * 60 * 0.16;
    this.vy += py * 9 * dt * 60 * 0.16;

    let nx = this.x + this.vx * dt;
    let ny = this.y + this.vy * dt;

    for (let pass = 0; pass < 2; pass++) {
      g.world.obstacleIndex.nearCircle(nx, ny, this.radius + 2, (o) => {
        if (!o.moveBlock) return;
        let res = null;
        if (o.shape === 'circle') res = resolveCircleCircle(nx, ny, this.radius, o.x, o.y, o.r);
        else res = resolveCircleRect(nx, ny, this.radius, o.x, o.y, o.w, o.h);
        if (res) { nx = res.x; ny = res.y; }
      });
    }

    const pad = 36;
    this.x = clamp(nx, pad, g.world.w - pad);
    this.y = clamp(ny, pad, g.world.h - pad);

    if (this.moving) this.walkPhase += dt * (this.sprinting ? 17 : 11);

    if (this.isPlayer) {
      this.moving = Math.hypot(this.vx, this.vy) > 20;
    } else if (wasMoving && !this.moving) {
      this.walkPhase = 0;
    }

    if (!this.isPlayer) {
      const moved = Math.hypot(this.x - this.lastPX, this.y - this.lastPY);
      const intend = Math.hypot(this.vx, this.vy) * dt;
      if (this.moveSpeed > 30 && moved < intend * 0.25 + 0.05) this.stuckT += dt;
      else this.stuckT = Math.max(0, this.stuckT - dt * 2);
      if (this.stuckT > 0.75) {
        this.stuckT = 0;
        this.path = null;
        this.pathT = 0;
        this.strafeDir *= -1;
        this.moveAng += rand(-1.2, 1.2);
      }
    }
    this.lastPX = this.x; this.lastPY = this.y;
  }

  draw(ctx, g) {
    if (!this.alive) return;
    const st = TEAM_STYLE[this.team];
    const face = this.angle;
    const bob = this.moving ? Math.sin(this.walkPhase) : 0;
    const flash = this.hitFlash > 0 ? this.hitFlash : 0;

    ctx.save();
    ctx.translate(this.x, this.y);

    // shadow
    ctx.fillStyle = 'rgba(16,22,12,.28)';
    ctx.beginPath(); ctx.ellipse(3, 5, 13, 9.5, 0, 0, TAU); ctx.fill();

    ctx.rotate(face);

    // legs
    ctx.fillStyle = st.dark;
    ctx.fillRect(-9 - bob * 2, 3.5, 10, 5.5);
    ctx.fillRect(-9 + bob * 2, -9, 10, 5.5);

    // backpack
    ctx.fillStyle = '#3e3d2f';
    ctx.fillRect(-13, -5, 7, 10);

    // torso
    ctx.fillStyle = st.uniform;
    ctx.beginPath(); ctx.ellipse(0, 0, 10, 8.4, 0, 0, TAU); ctx.fill();
    // vest
    ctx.fillStyle = st.vest;
    ctx.globalAlpha = 0.75;
    ctx.beginPath(); ctx.ellipse(-1, 0, 6.5, 6.8, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;

    // helmet
    ctx.fillStyle = st.helmet;
    ctx.beginPath(); ctx.arc(3.2, 0, 5.9, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    ctx.beginPath(); ctx.arc(4.4, -1.6, 2.4, 0, TAU); ctx.fill();

    // rifle
    const wl = this.weapon.len;
    ctx.fillStyle = '#22251d';
    ctx.fillRect(5, -1.6, wl, 3.2);
    ctx.fillStyle = '#3a3b2d';
    ctx.fillRect(4, -2.6, 7, 5.2);
    if (this.weapon.key === 'sniper') {
      ctx.fillStyle = '#181a14';
      ctx.fillRect(12, -3.4, 8, 3);
    }

    // muzzle flash
    if (this.muzzle > 0.25) {
      const mx = 5 + wl;
      const m = this.muzzle;
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(255,226,142,${0.9 * m})`;
      ctx.beginPath();
      ctx.moveTo(mx, 0);
      ctx.lineTo(mx + 13 * m, -5.5 * m);
      ctx.lineTo(mx + 8 * m, 0);
      ctx.lineTo(mx + 13 * m, 5.5 * m);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = `rgba(255,255,220,${0.9 * m})`;
      ctx.beginPath(); ctx.arc(mx, 0, 3.4 * m, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }

    if (flash > 0) {
      ctx.fillStyle = `rgba(255,235,220,${flash * 0.65})`;
      ctx.beginPath(); ctx.ellipse(0, 0, 12, 10, 0, 0, TAU); ctx.fill();
    }
    ctx.restore();

    // health bar for wounded soldiers
    if (this.hp < this.maxHp && !this.isPlayer) {
      const w = 24, h = 3;
      const x = this.x - w / 2, y = this.y - 25;
      ctx.fillStyle = 'rgba(8,10,6,.7)';
      ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
      ctx.fillStyle = this.team === 0 ? '#b6d36a' : '#e06a4d';
      ctx.fillRect(x, y, w * (this.hp / this.maxHp), h);
    }

    if (this.isPlayer) {
      // player highlight ring
      const ring = 0.5 + Math.sin(g.time * 3) * 0.18;
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.strokeStyle = `rgba(224,232,180,${0.28 + ring * 0.18})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(0, 0, 17.5, 0, TAU); ctx.stroke();
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = `rgba(224,232,180,${0.18 + ring * 0.12})`;
      ctx.beginPath(); ctx.arc(0, 0, 21.5, g.time * 0.7, g.time * 0.7 + TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // friendly marker / player chevron
      ctx.save();
      ctx.translate(this.x, this.y - 30 + Math.sin(g.time * 4) * 1.5);
      ctx.fillStyle = 'rgba(240,242,225,.9)';
      ctx.beginPath();
      ctx.moveTo(0, -4); ctx.lineTo(5, 3); ctx.lineTo(0, 1); ctx.lineTo(-5, 3);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    } else if (this.team === 0) {
      ctx.fillStyle = 'rgba(182,211,106,.55)';
      ctx.beginPath();
      ctx.moveTo(this.x, this.y - 27);
      ctx.lineTo(this.x + 3, this.y - 22);
      ctx.lineTo(this.x - 3, this.y - 22);
      ctx.closePath(); ctx.fill();
    }

    if (this.human && this.name) {
      ctx.save();
      ctx.font = '700 9px Consolas, "SFMono-Regular", Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = this.team === 0 ? 'rgba(216,232,178,.9)' : 'rgba(242,164,132,.92)';
      ctx.fillText(this.name, this.x, this.y - 36);
      ctx.restore();
    }
  }
}
