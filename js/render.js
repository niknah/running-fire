'use strict';

/* ============================================================
   RUNNING FIRE — world rendering
   ============================================================ */

function roundRectPath(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

Game.prototype.inView = function (x, y, pad = 80) {
  const v = this._view;
  return v && x > v.x0 - pad && x < v.x1 + pad && y > v.y0 - pad && y < v.y1 + pad;
};

Game.prototype.render = function () {
  const ctx = this.ctx, view = this.view, c = this.camera, world = this.world;
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.fillStyle = '#55663f';
  ctx.fillRect(0, 0, view.w, view.h);

  const vw = view.w / c.zoom, vh = view.h / c.zoom;
  const vx = c.x - vw / 2, vy = c.y - vh / 2;
  this._view = { x0: vx, y0: vy, x1: vx + vw, y1: vy + vh };

  ctx.save();
  ctx.translate(view.w / 2 + c.shakeX, view.h / 2 + c.shakeY);
  ctx.scale(c.zoom, c.zoom);
  ctx.translate(-c.x, -c.y);

  this.drawTerrain(ctx);
  this.drawBaseRings(ctx);
  this.drawDecals(ctx);
  this.drawCorpses(ctx);
  this.drawTreeShadows(ctx);

  for (const p of world.pickups) {
    if (this.inView(p.x, p.y, 40)) this.drawPickup(ctx, p);
  }

  this.drawMegaLayer(ctx);

  for (const b of this.bullets) if (b.alive && this.inView(b.x, b.y)) b.draw(ctx);
  for (const gr of this.grenades) if (gr.alive && this.inView(gr.x, gr.y)) gr.draw(ctx, this.time);

  this.drawParticles(ctx);
  this.drawRings(ctx);

  for (const t of world.trees) {
    if (this.inView(t.x, t.y, 120)) this.drawTreeCanopy(ctx, t);
  }
  for (const base of world.bases) {
    if (this.inView(base.x, base.y, 140)) this.drawFlag(ctx, base);
  }

  ctx.restore();
  this.ui.drawHUD(ctx);
};

Game.prototype.drawTerrain = function (ctx) {
  const v = this._view, world = this.world;
  const pad = 90;
  const sx = clamp(v.x0 - pad, 0, world.w);
  const sy = clamp(v.y0 - pad, 0, world.h);
  const ex = clamp(v.x1 + pad, 0, world.w);
  const ey = clamp(v.y1 + pad, 0, world.h);
  if (ex <= sx || ey <= sy) return;
  const S = 0.5;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(
    world.terrain,
    sx * S, sy * S, (ex - sx) * S, (ey - sy) * S,
    sx, sy, ex - sx, ey - sy
  );
};

Game.prototype.drawBaseRings = function (ctx) {
  const ownerCol = (o) => o === 0 ? '#b6d36a' : o === 1 ? '#e06a4d' : '#d8d5c0';
  for (const base of this.world.bases) {
    if (!this.inView(base.x, base.y, base.r + 80)) continue;
    ctx.save();
    ctx.translate(base.x, base.y);
    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = ownerCol(base.owner);
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 16]);
    ctx.beginPath(); ctx.arc(0, 0, base.r - 6, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);

    if (base.capProgress > 0.001 && base.capTeam >= 0) {
      const a0 = -Math.PI / 2;
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = ownerCol(base.capTeam);
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, base.r - 6, a0, a0 + TAU * clamp(base.capProgress, 0, 1));
      ctx.stroke();
    }
    if (base.flash > 0) {
      ctx.globalAlpha = base.flash * 0.4;
      ctx.fillStyle = ownerCol(base.owner);
      ctx.beginPath(); ctx.arc(0, 0, base.r * (1.15 - base.flash * 0.25), 0, TAU); ctx.fill();
    }
    ctx.restore();
  }
};

Game.prototype.drawTreeShadows = function (ctx) {
  ctx.save();
  ctx.fillStyle = 'rgba(24,31,18,.22)';
  for (const t of this.world.trees) {
    if (!this.inView(t.x, t.y, 120)) continue;
    ctx.beginPath();
    ctx.ellipse(t.x + 12, t.y + 14, t.crown * 0.85, t.crown * 0.62, 0.4, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
};

Game.prototype.drawDecals = function (ctx) {
  ctx.save();
  for (const d of this.decals) {
    if (!this.inView(d.x, d.y, 50)) continue;
    if (d.burn) {
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = '#2f2c22';
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#16150f';
      ctx.beginPath(); ctx.arc(d.x + rand(-4, 4), d.y + rand(-4, 4), d.r * 0.5, 0, TAU); ctx.fill();
    } else {
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = d.tone ? '#57201b' : '#5c241d';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(d.x + Math.cos(i * 2.1) * d.r * 0.4, d.y + Math.sin(i * 2.1) * d.r * 0.4, d.r * rand(0.45, 0.75), 0, TAU);
        ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
};

Game.prototype.drawCorpses = function (ctx) {
  for (const c of this.corpses) {
    if (!this.inView(c.x, c.y, 40)) continue;
    const alpha = c.t > 20 ? 1 - (c.t - 20) / 6 : 1;
    const st = TEAM_STYLE[c.team];
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(c.x, c.y);
    ctx.fillStyle = 'rgba(45,12,10,.28)';
    ctx.beginPath(); ctx.ellipse(2, 3, 15, 11, 0.4, 0, TAU); ctx.fill();
    ctx.rotate(c.angle + Math.PI / 2);
    ctx.fillStyle = st.dark;
    ctx.beginPath(); ctx.ellipse(0, 0, 8, 12, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = st.uniform;
    ctx.beginPath(); ctx.ellipse(0, 1, 6, 9.5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = st.helmet;
    ctx.beginPath(); ctx.arc(0, -7, 5.2, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#1f2118';
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(6, -2); ctx.lineTo(17, 4); ctx.stroke();
    ctx.restore();
  }
};

/* ---------------- sorted world layer ---------------- */

Game.prototype.drawMegaLayer = function (ctx) {
  const draws = [];
  for (const o of this.world.props) {
    if (!this.inView(o.x + (o.w || 0) / 2, o.y + (o.h || 0) / 2, 120)) continue;
    const y = o.kind === 'building' ? o.y + o.h : o.y + (o.h || (o.r || 20));
    draws.push({ y, kind: 'prop', o });
  }
  for (const t of this.world.trees) {
    if (!this.inView(t.x, t.y, 60)) continue;
    draws.push({ y: t.y, kind: 'tree', o: t });
  }
  for (const s of this.soldiers) {
    if (!s.alive || !this.inView(s.x, s.y, 40)) continue;
    draws.push({ y: s.y + 10, kind: 'soldier', o: s });
  }
  draws.sort((a, b) => a.y - b.y);

  for (const d of draws) {
    if (d.kind === 'soldier') d.o.draw(ctx, this);
    else if (d.kind === 'tree') this.drawTreeTrunk(ctx, d.o);
    else this.drawProp(ctx, d.o);
  }
};

Game.prototype.drawProp = function (ctx, o) {
  if (o.kind === 'building') this.drawBuilding(ctx, o);
  else if (o.kind === 'sandbag') this.drawSandbag(ctx, o);
  else if (o.kind === 'crate') this.drawCrateProp(ctx, o);
  else if (o.kind === 'car') this.drawCar(ctx, o);
  else if (o.kind === 'rock') this.drawRock(ctx, o);
};

Game.prototype.drawBuilding = function (ctx, o) {
  const st = o.style;
  ctx.save();
  // drop shadow
  ctx.fillStyle = 'rgba(13,18,10,.3)';
  ctx.fillRect(o.x + 13, o.y + 16, o.w, o.h);
  // walls
  ctx.fillStyle = st.wall;
  ctx.fillRect(o.x, o.y, o.w, o.h);
  ctx.fillStyle = 'rgba(0,0,0,.18)';
  ctx.fillRect(o.x + o.w - 6, o.y, 6, o.h);
  // roof
  ctx.fillStyle = st.roof;
  ctx.globalAlpha = o.shade;
  ctx.fillRect(o.x + 5, o.y + 5, o.w - 10, o.h - 10);
  ctx.globalAlpha = 1;
  // roof top-light
  ctx.fillStyle = 'rgba(255,255,255,.09)';
  ctx.fillRect(o.x + 5, o.y + 5, o.w - 10, 4);
  ctx.strokeStyle = st.edge;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(o.x + 5.5, o.y + 5.5, o.w - 11, o.h - 11);

  const v = o.variant % 4;
  if (v === 0) {
    ctx.fillStyle = st.ridge;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(o.x + 6, o.y + o.h / 2 - 2, o.w - 12, 4);
    ctx.globalAlpha = 1;
  } else if (v === 1) {
    ctx.fillStyle = '#3d4340';
    const vw = Math.min(18, o.w * 0.25), vh = Math.min(14, o.h * 0.3);
    ctx.fillRect(o.x + o.w * 0.2, o.y + o.h * 0.25, vw, vh);
    ctx.fillRect(o.x + o.w * 0.62, o.y + o.h * 0.58, vw, vh);
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    ctx.fillRect(o.x + o.w * 0.2, o.y + o.h * 0.25, vw, 2);
  } else if (v === 2) {
    ctx.fillStyle = 'rgba(190,208,190,.24)';
    const sw = o.w * 0.32, sh = o.h * 0.28;
    ctx.fillRect(o.x + o.w * 0.35, o.y + o.h * 0.18, sw, sh);
    ctx.strokeStyle = 'rgba(255,255,255,.16)';
    ctx.strokeRect(o.x + o.w * 0.35, o.y + o.h * 0.18, sw, sh);
  } else {
    ctx.strokeStyle = st.edge;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(o.x + 8, o.y + 8);
    ctx.lineTo(o.x + o.w - 10, o.y + o.h - 10);
    ctx.stroke();
  }
  ctx.restore();
};

Game.prototype.drawSandbag = function (ctx, o) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = 'rgba(15,20,10,.25)';
  ctx.beginPath(); ctx.ellipse(4, 5, 16, 8, o.rot || 0, 0, TAU); ctx.fill();
  ctx.rotate(o.rot || 0);
  ctx.fillStyle = '#8a7b53';
  roundRectPath(ctx, -15, -7.5, 30, 15, 5);
  ctx.fill();
  ctx.strokeStyle = '#675c3d';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(60,52,34,.55)';
  ctx.beginPath();
  ctx.moveTo(-5, -7); ctx.lineTo(-5, 7);
  ctx.moveTo(5, -7); ctx.lineTo(5, 7);
  ctx.stroke();
  ctx.fillStyle = 'rgba(225,215,175,.16)';
  roundRectPath(ctx, -13, -6.5, 26, 5, 2.5);
  ctx.fill();
  ctx.restore();
};

Game.prototype.drawCrateProp = function (ctx, o) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(o.rot || 0);
  ctx.fillStyle = 'rgba(15,20,10,.25)';
  ctx.fillRect(-10 + 3, -10 + 4, 23, 23);
  ctx.fillStyle = '#77603c';
  ctx.fillRect(-12, -12, 24, 24);
  ctx.strokeStyle = '#4c3c24';
  ctx.lineWidth = 2;
  ctx.strokeRect(-12, -12, 24, 24);
  ctx.beginPath();
  ctx.moveTo(-12, -12); ctx.lineTo(12, 12);
  ctx.moveTo(12, -12); ctx.lineTo(-12, 12);
  ctx.stroke();
  if (o.supply) {
    ctx.fillStyle = '#b6d36a';
    ctx.fillRect(-12, -2, 24, 4);
  }
  ctx.restore();
};

Game.prototype.drawCar = function (ctx, o) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(o.rot || 0);
  ctx.fillStyle = 'rgba(14,18,10,.28)';
  roundRectPath(ctx, -21, -9, 46, 23, 6); ctx.fill();
  ctx.fillStyle = o.burnt ? '#4a4036' : '#5d5b45';
  roundRectPath(ctx, -23, -12, 46, 24, 6);
  ctx.fill();
  ctx.strokeStyle = '#2c2b21';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // wheels
  ctx.fillStyle = '#24251d';
  ctx.fillRect(-16, -14, 10, 5);
  ctx.fillRect(-16, 9, 10, 5);
  ctx.fillRect(8, -14, 10, 5);
  ctx.fillRect(8, 9, 10, 5);
  // windows
  ctx.fillStyle = o.burnt ? '#312d27' : 'rgba(160,180,178,.4)';
  ctx.fillRect(-10, -8, 10, 16);
  ctx.fillRect(3, -8, 7, 16);
  ctx.fillStyle = 'rgba(255,255,255,.12)';
  ctx.fillRect(-23, -12, 46, 3);
  ctx.restore();
};

Game.prototype.drawRock = function (ctx, o) {
  ctx.save();
  ctx.translate(o.x, o.y);
  ctx.fillStyle = 'rgba(16,20,12,.25)';
  ctx.beginPath(); ctx.ellipse(4, 5, o.r * 1.05, o.r * 0.8, 0.3, 0, TAU); ctx.fill();
  ctx.fillStyle = '#7d7f70';
  ctx.beginPath();
  const n = 7;
  for (let i = 0; i < n; i++) {
    const a = (o.rot || 0) + (i / n) * TAU;
    const rr = o.r * (0.82 + Math.sin(i * 2.3) * 0.16);
    const x = Math.cos(a) * rr, y = Math.sin(a) * rr * 0.85;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.12)';
  ctx.beginPath(); ctx.ellipse(-o.r * 0.25, -o.r * 0.3, o.r * 0.45, o.r * 0.28, 0.4, 0, TAU); ctx.fill();
  ctx.restore();
};

Game.prototype.drawTreeTrunk = function (ctx, t) {
  ctx.save();
  ctx.fillStyle = 'rgba(15,20,10,.2)';
  ctx.beginPath(); ctx.ellipse(t.x + 3, t.y + 4, 8, 5, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#4b3c2c';
  ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, TAU); ctx.fill();
  ctx.fillStyle = '#5d4a35';
  ctx.beginPath(); ctx.arc(t.x - 1, t.y - 1, t.r * 0.55, 0, TAU); ctx.fill();
  ctx.restore();
};

Game.prototype.drawTreeCanopy = function (ctx, t) {
  const tone = t.tint;
  const cols = tone < 0.33 ? ['#3f5629', '#4b6532', '#58753b'] : tone < 0.66 ? ['#435b2d', '#506a37', '#5d7a40'] : ['#3a5128', '#47602f', '#547039'];
  const r = t.crown;
  ctx.save();
  ctx.globalAlpha = 0.94;
  ctx.fillStyle = cols[0];
  ctx.beginPath(); ctx.ellipse(t.x + 5, t.y + 3, r * 0.78, r * 0.64, t.rot, 0, TAU); ctx.fill();
  ctx.fillStyle = cols[1];
  ctx.beginPath(); ctx.ellipse(t.x - r * 0.25, t.y - r * 0.2, r * 0.7, r * 0.58, t.rot + 1, 0, TAU); ctx.fill();
  ctx.fillStyle = cols[2];
  ctx.beginPath(); ctx.ellipse(t.x + r * 0.22, t.y - r * 0.12, r * 0.55, r * 0.46, t.rot + 2, 0, TAU); ctx.fill();
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = 'rgba(190,214,140,.22)';
  ctx.beginPath(); ctx.ellipse(t.x - r * 0.3, t.y - r * 0.3, r * 0.3, r * 0.22, t.rot, 0, TAU); ctx.fill();
  ctx.restore();
};

/* ---------------- pickups & flags ---------------- */

Game.prototype.drawPickup = function (ctx, p) {
  const info = PICKUP_INFO[p.type];
  const bob = p.active ? Math.sin(p.bob) * 2 : 0;
  ctx.save();
  ctx.translate(p.x, p.y + bob);
  if (p.active) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.14 + Math.sin(p.bob * 1.5) * 0.05;
    ctx.fillStyle = info.tint;
    ctx.beginPath(); ctx.arc(0, 0, 24, 0, TAU); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  } else {
    ctx.globalAlpha = 0.25;
  }
  ctx.fillStyle = 'rgba(12,16,10,.3)';
  roundRectPath(ctx, -8 + 3, -8 + 4, 20, 20, 3); ctx.fill();
  ctx.fillStyle = p.active ? '#786442' : '#443c2c';
  roundRectPath(ctx, -10, -10, 20, 20, 3); ctx.fill();
  ctx.strokeStyle = p.active ? info.tint : '#5c5644';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // icon
  ctx.fillStyle = p.active ? info.tint : '#6c6652';
  if (p.type === 'medkit') {
    ctx.fillRect(-5, -1.6, 10, 3.2);
    ctx.fillRect(-1.6, -5, 3.2, 10);
  } else if (p.type === 'grenades') {
    ctx.beginPath(); ctx.arc(0, 1, 4, 0, TAU); ctx.fill();
    ctx.fillRect(-1.4, -6, 2.8, 3);
  } else {
    ctx.fillRect(-7, -1.4, 13, 2.8);
    ctx.fillRect(1, -4, 4, 2);
  }
  ctx.restore();
};

Game.prototype.drawFlag = function (ctx, base) {
  const ownerCol = base.owner === 0 ? '#b6d36a' : base.owner === 1 ? '#e06a4d' : '#d8d5c0';
  const ownerDark = base.owner === 0 ? '#6e8a38' : base.owner === 1 ? '#8f3f2b' : '#8f8c7c';
  const px = base.x, py = base.y + 8;
  const wave = Math.sin(this.time * 2.6 + base.order) * 3;

  ctx.save();
  ctx.fillStyle = 'rgba(12,16,10,.28)';
  ctx.beginPath(); ctx.ellipse(px + 8, py + 3, 10, 4, 0, 0, TAU); ctx.fill();

  // pole
  ctx.strokeStyle = '#2b2f25';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py - 64); ctx.stroke();
  ctx.fillStyle = '#3c4134';
  ctx.beginPath(); ctx.arc(px, py - 64, 3, 0, TAU); ctx.fill();

  // waving cloth
  ctx.fillStyle = ownerCol;
  ctx.beginPath();
  ctx.moveTo(px + 1, py - 63);
  ctx.lineTo(px + 37 + wave, py - 57 + wave * 0.5);
  ctx.lineTo(px + 33 - wave * 0.5, py - 40 - wave * 0.4);
  ctx.lineTo(px + 1, py - 44);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = ownerDark;
  ctx.globalAlpha = 0.8;
  ctx.fillRect(px + 1, py - 47, 34 + wave, 3);
  ctx.globalAlpha = 1;

  if (base.capTeam >= 0 && base.capProgress > 0.02) {
    const col = base.capTeam === 0 ? '#b6d36a' : '#e06a4d';
    ctx.fillStyle = 'rgba(8,10,6,.7)';
    ctx.fillRect(px - 22, py + 12, 44, 5);
    ctx.fillStyle = col;
    ctx.fillRect(px - 21, py + 13, 42 * clamp(base.capProgress, 0, 1), 3);
  }
  ctx.restore();
};

Game.prototype.drawParticles = function (ctx) {
  // smoke / blood
  for (const p of this.particles) {
    if (p.type !== 'smoke' && p.type !== 'blood') continue;
    if (!this.inView(p.x, p.y, 60)) continue;
    const a = 1 - p.t / p.life;
    ctx.globalAlpha = (p.type === 'smoke' ? 0.3 : 0.55) * a;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of this.particles) {
    if (p.type === 'smoke' || p.type === 'blood') continue;
    if (!this.inView(p.x, p.y, 60)) continue;
    const a = 1 - p.t / p.life;
    if (p.type === 'spark') {
      ctx.globalAlpha = a;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.018, p.y - p.vy * 0.018);
      ctx.stroke();
    } else if (p.type === 'flash') {
      ctx.globalAlpha = a * 0.85;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.4 + (1 - a) * 0.6), 0, TAU); ctx.fill();
    } else if (p.type === 'fire') {
      ctx.globalAlpha = a * 0.9;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * a, 0, TAU); ctx.fill();
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
};

Game.prototype.drawRings = function (ctx) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const r of this.rings) {
    const a = 1 - r.t / r.dur;
    ctx.globalAlpha = a * 0.5;
    ctx.strokeStyle = '#ffd9a0';
    ctx.lineWidth = 4 * a + 1;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, TAU); ctx.stroke();
  }
  ctx.restore();
};
