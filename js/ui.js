'use strict';

/* ============================================================
   RUNNING FIRE — HUD, minimap, menus
   ============================================================ */

class UI {
  constructor(game) {
    this.game = game;
    this.selectedDiff = 'normal';
    this.deathTotal = 4.5;

    const $ = (id) => document.getElementById(id);
    this.el = {
      menu: $('screen-menu'),
      pause: $('screen-pause'),
      result: $('screen-result'),
      death: $('death-overlay'),
      minimapWrap: $('minimap-wrap'),
      minimap: $('minimap'),
      damage: $('fx-damage'),
      mute: $('mute-indicator'),
      respawnNum: $('respawn-num'),
      respawnFill: $('respawn-fill'),
      pKills: $('p-kills'), pDeaths: $('p-deaths'), pCaps: $('p-caps'), pScore: $('p-score'),
      rKills: $('r-kills'), rDeaths: $('r-deaths'), rCaps: $('r-caps'), rScore: $('r-score'),
      resultTitle: $('result-title'),
      resultSub: $('result-sub'),
      resultKicker: $('result-kicker'),
      resultPanel: document.querySelector('#screen-result .panel'),
    };
    this.mm = this.el.minimap.getContext('2d');
    this.mmScaleX = 280 / game.world.w;
    this.mmScaleY = 175 / game.world.h;

    this.bindEvents();
  }

  bindEvents() {
    const g = this.game;
    const click = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', (e) => { e.preventDefault(); g.audio.init(); g.audio.uiClick(); fn(); });
    };
    click('deploy', () => g.deploy());
    click('resume', () => g.resume());
    click('restart', () => g.restart());
    click('again', () => g.deploy());

    document.querySelectorAll('#difficulty button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedDiff = btn.dataset.diff;
        document.querySelectorAll('#difficulty button').forEach((b) => b.classList.toggle('active', b === btn));
        g.audio.init();
        g.audio.uiClick();
      });
    });
  }

  /* ---------------- screens ---------------- */

  showMenu() {
    this.el.menu.classList.remove('hidden');
    this.el.pause.classList.add('hidden');
    this.el.result.classList.add('hidden');
    this.el.death.classList.add('hidden');
    this.el.minimapWrap.classList.add('hidden');
  }

  hideMenu() { this.el.menu.classList.add('hidden'); }

  showGameUI() { this.el.minimapWrap.classList.remove('hidden'); }

  showPause() {
    this.el.pKills.textContent = this.game.stats.kills;
    this.el.pDeaths.textContent = this.game.stats.deaths;
    this.el.pCaps.textContent = this.game.stats.captures;
    this.el.pScore.textContent = this.game.stats.score;
    this.el.pause.classList.remove('hidden');
  }

  hidePause() { this.el.pause.classList.add('hidden'); }

  showResult(win) {
    const g = this.game;
    this.el.resultTitle.textContent = win ? 'VICTORY' : 'DEFEAT';
    this.el.resultKicker.textContent = win ? 'OPERATION COMPLETE' : 'OPERATION FAILED';
    this.el.resultSub.textContent = win
      ? 'Every flag flies green. The valley is ours.'
      : 'The last base has fallen. The valley is lost.';
    this.el.resultPanel.classList.toggle('defeat', !win);
    this.el.rKills.textContent = g.stats.kills;
    this.el.rDeaths.textContent = g.stats.deaths;
    this.el.rCaps.textContent = g.stats.captures;
    this.el.rScore.textContent = g.stats.score;
    this.el.result.classList.remove('hidden');
    this.el.death.classList.add('hidden');
    this.el.pause.classList.add('hidden');
    this.el.minimapWrap.classList.add('hidden');
  }

  hideResult() { this.el.result.classList.add('hidden'); }

  showDeath(total) {
    this.deathTotal = total;
    this.el.death.classList.remove('hidden');
    this.el.respawnFill.style.transform = 'scaleX(1)';
  }

  updateDeath(timer) {
    const t = Math.max(0, timer);
    this.el.respawnNum.textContent = Math.ceil(t);
    this.el.respawnFill.style.transform = `scaleX(${clamp(t / this.deathTotal, 0, 1)})`;
  }

  hideDeath() { this.el.death.classList.add('hidden'); }

  setPlayerDead() { /* death overlay is opened by game.onPlayerKilled */ }

  showMute(muted) { this.el.mute.classList.toggle('hidden', !muted); }

  updateDamage(flash, player) {
    let v = flash;
    if (player && player.alive && player.hp < 38) {
      v = Math.max(v, 0.14 + Math.sin(this.game.time * 5.5) * 0.07);
    }
    this.el.damage.style.opacity = clamp(v, 0, 0.9).toFixed(3);
  }

  /* ---------------- HUD ---------------- */

  panel(ctx, x, y, w, h, accent) {
    ctx.fillStyle = 'rgba(8,12,7,.64)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(214,219,190,.16)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    if (accent) {
      ctx.fillStyle = accent;
      ctx.fillRect(x, y, 2, Math.min(h, 34));
    }
  }

  text(ctx, str, x, y, size, color, align = 'left', weight = '400') {
    ctx.font = `${weight} ${size}px Consolas, "SFMono-Regular", Menlo, monospace`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  drawHUD(ctx) {
    const g = this.game;
    if (g.state === 'menu' || g.state === 'paused' || g.state === 'over') return;
    const view = g.view;
    const p = g.player;

    this.drawTopBar(ctx);
    this.drawFeed(ctx);
    this.drawHealth(ctx);
    this.drawWeapon(ctx);
    this.drawToasts(ctx);
    this.drawDamageDir(ctx);
    this.drawFrontlineCompass(ctx);

    if (p && p.alive && g.state === 'playing') this.drawCrosshair(ctx);
    if (g.nearPickup && p && p.alive) this.drawPickupPrompt(ctx, g.nearPickup);
  }

  drawFrontlineCompass(ctx) {
    const g = this.game, p = g.player, view = g.view;
    if (!p || !p.alive) return;
    const T = g.myTeam === 1 ? 1 : 0, E = 1 - T;

    let obj = null, mode = 'assault';
    for (const b of g.world.bases) {
      if (b.owner === T && b.underAttack && b.capTeam === E) {
        if (!obj || b.capProgress > obj.capProgress) { obj = b; mode = 'defend'; }
      }
    }
    if (!obj) { obj = g.getFrontline(T); mode = 'assault'; }
    if (!obj) return;

    const sx = (obj.x - g.camera.x) * g.camera.zoom + view.w / 2;
    const sy = (obj.y - g.camera.y) * g.camera.zoom + view.h / 2;
    const margin = 118;
    const onScreen = sx > margin && sx < view.w - margin && sy > margin && sy < view.h - margin;
    const col = mode === 'defend'
      ? (E === 0 ? '#b6d36a' : '#e06a4d')
      : (T === 0 ? '#c9dba0' : '#e6a58f');
    const meters = Math.round(dist(p.x, p.y, obj.x, obj.y) / 10);

    if (onScreen) return;

    const ang = Math.atan2(sy - view.h / 2, sx - view.w / 2);
    const rx = view.w / 2 - margin, ry = view.h / 2 - margin;
    const t = Math.min(Math.abs(rx / Math.cos(ang)), Math.abs(ry / Math.sin(ang)));
    const ax = view.w / 2 + Math.cos(ang) * t;
    const ay = view.h / 2 + Math.sin(ang) * t;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(ang);
    ctx.fillStyle = col;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(-7, 7.5);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-7, -7.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.9;
    this.text(ctx, `${obj.short} ${meters}m`, ax, ay + 24, 9, col, 'center', '700');
    ctx.restore();
  }

  drawTopBar(ctx) {
    const g = this.game, view = g.view;
    const bases = g.world.bases;
    const T = g.myTeam === 1 ? 1 : 0, E = 1 - T;
    const allyCol = T === 0 ? '#b6d36a' : '#e06a4d';
    const foeCol = T === 0 ? '#e06a4d' : '#b6d36a';
    const n = bases.length;
    const gap = 6;
    const cw = clamp((view.w - 120) / n - gap, 44, 86);
    const totalW = n * cw + (n - 1) * gap;
    let x = view.w / 2 - totalW / 2;
    const y = 16;

    ctx.fillStyle = 'rgba(8,12,7,.6)';
    ctx.fillRect(x - 9, y - 7, totalW + 18, 55);
    ctx.strokeStyle = 'rgba(214,219,190,.15)';
    ctx.strokeRect(x - 8.5, y - 6.5, totalW + 17, 54);

    const front = g.getFrontline(T);
    let defend = null;
    for (const b of bases) {
      if (b.owner === T && b.underAttack && b.capTeam === E) {
        if (!defend || b.capProgress > defend.capProgress) defend = b;
      }
    }
    const pulse = 0.45 + Math.sin(g.time * 4) * 0.25;

    for (const base of bases) {
      const ownerCol = base.owner === 0 ? '#b6d36a' : base.owner === 1 ? '#e06a4d' : '#c9c5b0';
      const isFront = front === base;
      const isDefend = defend === base;
      ctx.fillStyle = 'rgba(255,255,255,.045)';
      ctx.fillRect(x, y, cw, 40);

      if (isFront || isDefend) {
        ctx.strokeStyle = isDefend ? `rgba(224,106,77,${pulse})` : `rgba(220,228,170,${pulse})`;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 0.75, y + 0.75, cw - 1.5, 38.5);
      }

      // pennant
      const fx = x + 9, fy = y + 7;
      ctx.strokeStyle = '#b9b8a4';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy + 16); ctx.stroke();
      ctx.fillStyle = ownerCol;
      ctx.beginPath();
      ctx.moveTo(fx + 1, fy);
      ctx.lineTo(fx + 12, fy + 2.5);
      ctx.lineTo(fx + 9, fy + 7.5);
      ctx.lineTo(fx + 1, fy + 7);
      ctx.closePath(); ctx.fill();

      this.text(ctx, base.short, x + cw / 2 + 4, y + 21, cw < 56 ? 7 : 8, 'rgba(232,231,214,.86)', 'center', '700');

      // capture / ownership bar
      const barY = y + 34, barW = cw - 10;
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(x + 5, barY, barW, 3);
      if (base.capProgress > 0.01 && base.capTeam >= 0) {
        ctx.fillStyle = base.capTeam === 0 ? '#b6d36a' : '#e06a4d';
        ctx.fillRect(x + 5, barY, barW * clamp(base.capProgress, 0, 1), 3);
      } else if (base.owner >= 0) {
        ctx.fillStyle = ownerCol;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(x + 5, barY, barW, 3);
        ctx.globalAlpha = 1;
      }

      x += cw + gap;
    }

    // objective line
    let objText;
    let objCol = '#d9d7c3';
    if (defend) {
      objText = `DEFEND ▸ ${defend.name}`;
      objCol = '#e06a4d';
    } else if (front) {
      objText = `ASSAULT ▸ ${front.name}`;
    } else {
      objText = 'VALLEY SECURED';
      objCol = allyCol;
    }
    this.text(ctx, objText, view.w / 2, y + 64, 9, objCol, 'center', '700');

    // left intel block
    const allies = g.soldiers.filter((s) => s.alive && s.team === T && !s.isPlayer).length + (g.player && g.player.alive && g.player.team === T ? 1 : 0);
    const enemies = g.soldiers.filter((s) => s.alive && s.team === E).length;
    const px = 18, py = 16;
    this.panel(ctx, px, py, 176, 60, allyCol);
    this.text(ctx, g.diff && g.diff.key === 'net' ? `${T === 0 ? 'GREEN' : 'RED'} SECTOR` : 'SECTOR 7 // VALLEY', px + 10, py + 15, 8, '#8f927e', 'left', '700');
    this.text(ctx, `ALLIED  ${String(allies).padStart(2, '0')}`, px + 10, py + 34, 10, allyCol, 'left', '700');
    this.text(ctx, `HOSTILE ${String(enemies).padStart(2, '0')}`, px + 10, py + 50, 10, foeCol, 'left', '700');
  }

  drawFeed(ctx) {
    const g = this.game, view = g.view;
    const right = view.w - 18;
    this.text(ctx, `SCORE ${String(g.stats.score).padStart(5, '0')}`, right, 30, 10, '#c9c8b4', 'right', '700');
    this.text(ctx, `${g.diff.label}`, right, 46, 8, '#858874', 'right', '700');

    let y = 66;
    for (const f of g.feed) {
      const a = clamp(Math.min(f.t * 6, (f.life - f.t) / 1.2), 0, 1);
      ctx.globalAlpha = a;
      this.text(ctx, f.text, right, y, 9, f.color, 'right', '700');
      ctx.globalAlpha = 1;
      y += 15;
    }
  }

  drawHealth(ctx) {
    const g = this.game, p = g.player, view = g.view;
    const w = 236, h = 62;
    const x = 18, y = view.h - 18 - h;
    this.panel(ctx, x, y, w, h, 'rgba(182,211,106,.65)');
    this.text(ctx, 'VITALS', x + 10, y + 15, 8, '#8f927e', 'left', '700');
    this.text(ctx, `${Math.ceil(p ? Math.max(0, p.hp) : 0)}`, x + w - 10, y + 17, 12, p && p.hp < 35 ? '#e06a4d' : '#d8d5c0', 'right', '700');

    const barX = x + 10, barY = y + 23, barW = w - 20;
    ctx.fillStyle = 'rgba(0,0,0,.5)';
    ctx.fillRect(barX, barY, barW, 8);
    if (p) {
      const frac = clamp(p.hp / p.maxHp, 0, 1);
      const col = frac > 0.55 ? '#b6d36a' : frac > 0.28 ? '#d6b85a' : '#e06a4d';
      ctx.fillStyle = col;
      ctx.fillRect(barX, barY, barW * frac, 8);
      for (let i = 1; i < 10; i++) {
        ctx.fillStyle = 'rgba(8,12,7,.35)';
        ctx.fillRect(barX + (barW / 10) * i, barY, 1, 8);
      }
    }

    // stamina
    this.text(ctx, 'STAMINA', x + 10, y + 48, 7, '#7f8270', 'left', '700');
    const sx = x + 58, sy = y + 42, sw = 86;
    ctx.fillStyle = 'rgba(0,0,0,.5)';
    ctx.fillRect(sx, sy, sw, 4);
    if (p) {
      ctx.fillStyle = p.sprinting ? '#d6b85a' : '#7f9a6a';
      ctx.fillRect(sx, sy, sw * clamp(p.stamina / 100, 0, 1), 4);
    }

    // grenades
    const gx = x + w - 66;
    this.text(ctx, 'FRAG', gx - 4, y + 48, 7, '#7f8270', 'left', '700');
    for (let i = 0; i < 4; i++) {
      const on = p && i < p.grenades;
      ctx.fillStyle = on ? '#b6d36a' : 'rgba(255,255,255,.12)';
      ctx.beginPath(); ctx.arc(gx + 28 + i * 8, y + 46, 2.6, 0, TAU); ctx.fill();
    }
  }

  drawWeapon(ctx) {
    const g = this.game, p = g.player, view = g.view;
    const w = 236, h = 76;
    const x = view.w - 18 - w;
    const mmH = 175 + 42;
    const y = view.h - 18 - mmH - 12 - h;
    this.panel(ctx, x, y, w, h, 'rgba(214,219,190,.25)');
    if (!p) return;
    const wp = p.weapon;
    this.text(ctx, wp.name, x + 10, y + 17, 10, '#dcd9c5', 'left', '700');
    this.text(ctx, wp.short, x + w - 10, y + 17, 8, '#8f927e', 'right', '700');

    const frac = p.mag / wp.mag;
    this.text(ctx, String(p.mag), x + 10, y + 51, 28, frac <= 0.2 ? '#e06a4d' : '#e7e3d0', 'left', '700');
    this.text(ctx, `/ ${wp.mag}`, x + 52, y + 49, 11, '#959784', 'left', '700');

    // mag pips
    const pipX = x + 98, pipY = y + 38, pipW = w - 110;
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.fillRect(pipX, pipY, pipW, 4);
    ctx.fillStyle = frac <= 0.2 ? '#e06a4d' : '#b6d36a';
    ctx.fillRect(pipX, pipY, pipW * clamp(frac, 0, 1), 4);

    if (p.reloadT > 0) {
      const r = 1 - p.reloadT / wp.reload;
      this.text(ctx, 'RELOADING', x + 10, y + 68, 8, '#d6b85a', 'left', '700');
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      ctx.fillRect(x + 78, y + 62, w - 88, 4);
      ctx.fillStyle = '#d6b85a';
      ctx.fillRect(x + 78, y + 62, (w - 88) * clamp(r, 0, 1), 4);
    } else {
      this.text(ctx, 'LMB FIRE', x + 10, y + 68, 7, '#777a68', 'left', '700');
      this.text(ctx, `G ×${p.grenades}`, x + w - 10, y + 68, 8, '#9a9c88', 'right', '700');
    }

    // objective / shake status
    if (g.damageFlash > 0.35) {
      this.text(ctx, 'UNDER FIRE', x + w - 10, y - 10, 9, '#e06a4d', 'right', '700');
    }
  }

  drawScoreboard(ctx) {
    const g = this.game, view = g.view;
    const all = (g.lastSnap && g.lastSnap.players) || [];
    if (!all.length) return;
    const rows = [...all].sort((a, b) => b.score - a.score || b.kills - a.kills);
    const w = Math.min(600, view.w - 80);
    const rowH = 22;
    const h = 78 + rows.length * rowH;
    const x = (view.w - w) / 2;
    const y = Math.max(20, (view.h - h) / 2);

    ctx.fillStyle = 'rgba(4,7,4,.62)';
    ctx.fillRect(0, 0, view.w, view.h);
    this.panel(ctx, x, y, w, h, 'rgba(182,211,106,.7)');

    this.text(ctx, 'BATTLE ROSTER', x + 16, y + 26, 13, '#e6e3d0', 'left', '700');
    this.text(ctx, `${rows.length} ONLINE`, x + w - 16, y + 26, 9, '#8f927e', 'right', '700');

    const colK = x + w - 196, colD = x + w - 150, colC = x + w - 100, colS = x + w - 16;
    const hy = y + 50;
    this.text(ctx, 'PLAYER', x + 16, hy, 8, '#8f927e', 'left', '700');
    this.text(ctx, 'K', colK, hy, 8, '#8f927e', 'right', '700');
    this.text(ctx, 'D', colD, hy, 8, '#8f927e', 'right', '700');
    this.text(ctx, 'CAP', colC, hy, 8, '#8f927e', 'right', '700');
    this.text(ctx, 'SCORE', colS, hy, 8, '#8f927e', 'right', '700');

    let ry = y + 66;
    for (const p of rows) {
      const me = p.id === g.clientId;
      if (me) {
        ctx.fillStyle = 'rgba(182,211,106,.10)';
        ctx.fillRect(x + 8, ry - 14, w - 16, rowH);
      }
      const col = p.team === 0 ? '#b6d36a' : '#e06a4d';
      ctx.fillStyle = col;
      ctx.fillRect(x + 16, ry - 9, 3, 12);
      this.text(ctx, p.alive ? p.name : `${p.name} · KIA`, x + 28, ry, 10,
        p.alive ? '#dcd9c5' : 'rgba(220,217,197,.42)', 'left', '700');
      this.text(ctx, String(p.kills), colK, ry, 10, '#dcd9c5', 'right');
      this.text(ctx, String(p.deaths), colD, ry, 10, '#a8aa96', 'right');
      this.text(ctx, String(p.caps), colC, ry, 10, '#a8aa96', 'right');
      this.text(ctx, String(p.score), colS, ry, 10, col, 'right', '700');
      ry += rowH;
    }

    this.text(ctx, 'TAB — RELEASE TO CLOSE', view.w / 2, y + h - 12, 8, '#7c7f6c', 'center', '700');
  }

  drawCrosshair(ctx) {
    const g = this.game;
    const m = g.input.mouse;
    const p = g.player;
    if (!p || !p.alive) return;

    let hover = false;
    if (g.spatial) {
      const foe = g.myTeam === 1 ? 0 : 1;
      g.spatial.query(g.mouseWorld.x, g.mouseWorld.y, 34, (s) => {
        if (s.alive && s.team === foe) hover = true;
      });
    }

    const spread = p.weapon.spread * (1 + p.heat * 1.15) * (p.moving ? (p.sprinting ? 2.2 : 1.55) : 1);
    const gap = 4 + spread * 1100;
    const col = hover ? '#e06a4d' : 'rgba(240,239,225,.92)';

    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.4;
    if (p.reloadT > 0) ctx.globalAlpha = 0.45;
    const len = hover ? 9 : 7;
    ctx.beginPath();
    ctx.moveTo(m.x - gap - len, m.y); ctx.lineTo(m.x - gap, m.y);
    ctx.moveTo(m.x + gap, m.y); ctx.lineTo(m.x + gap + len, m.y);
    ctx.moveTo(m.x, m.y - gap - len); ctx.lineTo(m.x, m.y - gap);
    ctx.moveTo(m.x, m.y + gap); ctx.lineTo(m.x, m.y + gap + len);
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(m.x, m.y, 1.3, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;

    if (p.reloadT > 0) {
      ctx.strokeStyle = 'rgba(214,184,90,.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(m.x, m.y, gap + 9, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - p.reloadT / p.weapon.reload));
      ctx.stroke();
    }

    if (g.hitmarker > 0) {
      const a = clamp(g.hitmarker / 0.22, 0, 1);
      const s = 12, o = 5;
      ctx.strokeStyle = `rgba(255,240,220,${a})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(m.x - 1, m.y - 1); ctx.lineTo(m.x - o - s, m.y - o - s);
      ctx.moveTo(m.x + 1, m.y - 1); ctx.lineTo(m.x + o + s, m.y - o - s);
      ctx.moveTo(m.x - 1, m.y + 1); ctx.lineTo(m.x - o - s, m.y + o + s);
      ctx.moveTo(m.x + 1, m.y + 1); ctx.lineTo(m.x + o + s, m.y + o + s);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawPickupPrompt(ctx, pickup) {
    const g = this.game, p = g.player;
    if (!p) return;
    const info = PICKUP_INFO[pickup.type];
    const sx = (pickup.x - g.camera.x) * g.camera.zoom + g.view.w / 2;
    const sy = (pickup.y - g.camera.y) * g.camera.zoom + g.view.h / 2 - 34;
    ctx.save();
    ctx.font = '700 10px Consolas, monospace';
    const label = `PICK UP ${info.name}`;
    const tw = ctx.measureText(label).width;
    const w = tw + 42;
    ctx.fillStyle = 'rgba(8,12,7,.78)';
    ctx.fillRect(sx - w / 2, sy - 15, w, 22);
    ctx.strokeStyle = 'rgba(214,219,190,.25)';
    ctx.strokeRect(sx - w / 2 + 0.5, sy - 14.5, w - 1, 21);
    ctx.fillStyle = info.tint;
    ctx.fillRect(sx - w / 2, sy - 15, 2, 22);
    ctx.fillStyle = info.tint;
    ctx.font = '700 10px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('[E]', sx - w / 2 + 9, sy + 1);
    ctx.fillStyle = '#e8e5d2';
    ctx.fillText(label, sx - w / 2 + 31, sy + 1);
    ctx.restore();
  }

  drawToasts(ctx) {
    const g = this.game, view = g.view;
    let y = 116;
    for (const t of g.toasts) {
      const a = clamp(Math.min(t.t * 5, (t.life - t.t) * 1.6), 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = '700 15px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.fillText(t.text, view.w / 2 + 1, y + 1);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, view.w / 2, y);
      const tw = ctx.measureText(t.text).width;
      ctx.fillStyle = t.color;
      ctx.globalAlpha = a * 0.6;
      ctx.fillRect(view.w / 2 - tw / 2, y + 6, tw, 1.5);
      ctx.restore();
      y += 28;
    }
  }

  drawDamageDir(ctx) {
    const g = this.game, p = g.player, view = g.view;
    if (!g.damageDir || !p) return;
    const a = g.damageDir.t / 1.2;
    const sx = (p.x - g.camera.x) * g.camera.zoom + view.w / 2;
    const sy = (p.y - g.camera.y) * g.camera.zoom + view.h / 2;
    const ang = g.damageDir.a;
    ctx.save();
    ctx.strokeStyle = `rgba(224,90,60,${a * 0.85})`;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(sx, sy, 64, ang - 0.3, ang + 0.3);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- minimap ---------------- */

  drawMinimap() {
    const g = this.game;
    if (!this.mm || this.el.minimapWrap.classList.contains('hidden')) return;
    const ctx = this.mm;
    ctx.clearRect(0, 0, 280, 175);
    ctx.drawImage(g.world.minimapBg, 0, 0, 280, 175);
    const sx = 280 / g.world.w, sy = 175 / g.world.h;

    // viewport
    const vw = g.view.w / g.camera.zoom, vh = g.view.h / g.camera.zoom;
    ctx.strokeStyle = 'rgba(240,238,220,.32)';
    ctx.lineWidth = 1;
    ctx.strokeRect((g.camera.x - vw / 2) * sx, (g.camera.y - vh / 2) * sy, vw * sx, vh * sy);

    // bases
    for (const base of g.world.bases) {
      const col = base.owner === 0 ? '#b6d36a' : base.owner === 1 ? '#e06a4d' : '#d8d5c0';
      const bx = base.x * sx, by = base.y * sy;
      const size = 5.5;
      if (base.flash > 0) {
        ctx.fillStyle = `rgba(255,255,235,${base.flash * 0.5})`;
        ctx.beginPath(); ctx.arc(bx, by, 12 * base.flash + 4, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = 'rgba(6,9,5,.7)';
      ctx.fillRect(bx - size - 1, by - size - 1, size * 2 + 2, size * 2 + 2);
      ctx.fillStyle = col;
      ctx.fillRect(bx - size, by - size, size * 2, size * 2);
      ctx.fillStyle = 'rgba(6,9,5,.8)';
      ctx.fillRect(bx - 1, by - size, 2, size * 2);
      if (base.underAttack) {
        ctx.strokeStyle = `rgba(255,120,90,${0.4 + Math.sin(g.time * 7) * 0.3})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(bx, by, 10, 0, TAU); ctx.stroke();
      }
      if (base.capProgress > 0.01 && base.capTeam >= 0) {
        ctx.strokeStyle = base.capTeam === 0 ? '#d7eea0' : '#ff9c82';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(bx, by, 9, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(base.capProgress, 0, 1));
        ctx.stroke();
      }
    }

    // soldiers
    for (const s of g.soldiers) {
      if (!s.alive || s.isPlayer) continue;
      ctx.fillStyle = s.team === 0 ? 'rgba(182,211,106,.85)' : 'rgba(224,106,77,.9)';
      ctx.fillRect(s.x * sx - 1, s.y * sy - 1, 2, 2);
    }
    if (g.player && g.player.alive) {
      const p = g.player;
      const px = p.x * sx, py = p.y * sy;
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${0.35 + Math.sin(g.time * 5) * 0.2})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(px, py, 7.5, 0, TAU); ctx.stroke();
      ctx.translate(px, py);
      ctx.rotate(p.aimAngle);
      ctx.fillStyle = 'rgba(10,14,8,.85)';
      ctx.beginPath();
      ctx.moveTo(7, 0); ctx.lineTo(-4, 4.6); ctx.lineTo(-2, 0); ctx.lineTo(-4, -4.6);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(5.5, 0); ctx.lineTo(-3.4, 3.4); ctx.lineTo(-1.5, 0); ctx.lineTo(-3.4, -3.4);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    // border ticks
    ctx.strokeStyle = 'rgba(214,219,190,.12)';
    ctx.strokeRect(0.5, 0.5, 279, 174);
  }
}
