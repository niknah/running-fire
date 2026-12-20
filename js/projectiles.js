'use strict';

/* ============================================================
   RUNNING FIRE — bullets & grenades
   ============================================================ */

let BULLET_UID = 0;
let GRENADE_UID = 0;

class Bullet {
  constructor(game, x, y, angle, weapon, owner, dmgMul) {
    this.id = ++BULLET_UID;
    this.x = x; this.y = y;
    this.px = x; this.py = y;
    this.angle = angle;
    this.weapon = weapon;
    this.owner = owner;
    this.team = owner.team;
    this.speed = weapon.speed;
    this.dmg = weapon.dmg * (dmgMul === undefined ? 1 : dmgMul);
    this.rangeLeft = weapon.range;
    this.color = weapon.tracer || '#ffe9a8';
    this.alive = true;
    this.width = weapon.key === 'sniper' ? 2 : weapon.key === 'smg' ? 1.2 : 1.5;
  }

  update(dt, g) {
    if (!this.alive) return;
    const step = this.speed * dt;
    const nx = this.x + Math.cos(this.angle) * step;
    const ny = this.y + Math.sin(this.angle) * step;

    const obsHit = g.world.obstacleIndex.firstBulletHit(this.x, this.y, nx, ny);
    let bestT = obsHit ? obsHit.t : 1;
    let target = null;

    g.spatial.queryRect(this.x - 12, this.y - 12, nx + 12, ny + 12, (s) => {
      if (!s.alive || s.team === this.team) return;
      const t = segCircle(this.x, this.y, nx, ny, s.x, s.y, s.radius + 2.5);
      if (t >= 0 && t < bestT) { bestT = t; target = s; }
    });

    const hx = lerp(this.x, nx, bestT);
    const hy = lerp(this.y, ny, bestT);
    this.px = this.x; this.py = this.y;
    this.x = hx; this.y = hy;
    this.rangeLeft -= step * bestT;

    if (target) {
      g.hitSoldier(target, this.dmg, this);
      this.alive = false;
    } else if (obsHit) {
      g.impact(hx, hy, this.angle, this.weapon);
      this.alive = false;
    } else if (this.rangeLeft <= 0) {
      this.alive = false;
    }
  }

  draw(ctx) {
    const alpha = Math.min(1, this.rangeLeft / 120 + 0.25);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = this.color;
    ctx.globalAlpha = 0.28 * alpha;
    ctx.lineWidth = this.width * 3.2;
    ctx.beginPath(); ctx.moveTo(this.px, this.py); ctx.lineTo(this.x, this.y); ctx.stroke();
    ctx.globalAlpha = 0.92 * alpha;
    ctx.lineWidth = this.width;
    ctx.beginPath(); ctx.moveTo(this.px, this.py); ctx.lineTo(this.x, this.y); ctx.stroke();
    ctx.fillStyle = '#fffbe8';
    ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.arc(this.x, this.y, this.width * 0.85, 0, TAU); ctx.fill();
    ctx.restore();
  }
}

class Grenade {
  constructor(game, owner, tx, ty) {
    this.id = ++GRENADE_UID;
    this.game = game;
    this.owner = owner;
    this.team = owner.team;
    this.sx = owner.x; this.sy = owner.y;
    this.tx = tx; this.ty = ty;
    const d = dist(this.sx, this.sy, tx, ty);
    this.dur = clamp(0.55 + d / 520, 0.75, 1.7);
    this.t = 0;
    this.alive = true;
    this.spin = rand(0, TAU);
    this.arcH = 60 + d * 0.12;
  }

  update(dt) {
    this.t += dt / this.dur;
    this.spin += dt * 13;
    if (this.t >= 1) {
      this.alive = false;
      this.game.explode(this.tx, this.ty, this.team, this.owner, 1);
    }
  }

  draw(ctx, time) {
    const t = clamp(this.t, 0, 1);
    const x = lerp(this.sx, this.tx, t);
    const y = lerp(this.sy, this.ty, t);
    const z = Math.sin(t * Math.PI) * this.arcH;

    ctx.save();
    ctx.strokeStyle = 'rgba(230,225,200,.16)';
    ctx.setLineDash([3, 7]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(this.sx, this.sy);
    ctx.quadraticCurveTo((this.sx + this.tx) / 2, (this.sy + this.ty) / 2 - this.arcH * 1.2, this.tx, this.ty);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(10,14,8,.35)';
    ctx.beginPath(); ctx.ellipse(x + 3, y + 3, 5, 3.6, 0, 0, TAU); ctx.fill();

    ctx.translate(x, y - z);
    ctx.rotate(this.spin);
    ctx.fillStyle = '#4d5c35';
    ctx.beginPath(); ctx.ellipse(0, 0, 5.4, 4, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#2f3822';
    ctx.fillRect(-1.5, -5.5, 3.2, 3);
    ctx.fillStyle = 'rgba(255,255,255,.22)';
    ctx.beginPath(); ctx.ellipse(-1.4, -1.2, 2, 1.4, 0, 0, TAU); ctx.fill();
    ctx.restore();

    if (this.t > 0.72) {
      const pulse = (this.t - 0.72) / 0.28;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(255,120,60,${0.25 + Math.sin(time * 30) * 0.2 * pulse})`;
      ctx.beginPath(); ctx.arc(x, y, 15 + pulse * 8, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }
}
