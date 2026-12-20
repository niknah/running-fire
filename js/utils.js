'use strict';

/* ============================================================
   RUNNING FIRE — core math, random, spatial queries, pathfinding
   ============================================================ */

const TAU = Math.PI * 2;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
const smoothstep = (t) => t * t * (3 - 2 * t);

function rand(a = 0, b) {
  if (b === undefined) { b = a; a = 0; }
  return a + Math.random() * (b - a);
}
function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }
function chance(p) { return Math.random() < p; }
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dist2(ax, ay, bx, by) { const dx = bx - ax, dy = by - ay; return dx * dx + dy * dy; }
function dist(ax, ay, bx, by) { return Math.sqrt(dist2(ax, ay, bx, by)); }
function normAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}
function angleDiff(a, b) { return normAngle(b - a); }
function turnToward(a, b, maxStep) {
  const d = normAngle(b - a);
  return a + clamp(d, -maxStep, maxStep);
}

/* ---------- segment intersection ---------- */

function segCircle(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1, dy = y2 - y1;
  const fx = x1 - cx, fy = y1 - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-9) return (fx * fx + fy * fy <= r * r) ? 0 : -1;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  const t = (-b - sq) / (2 * a);
  return (t >= 0 && t <= 1) ? t : -1;
}

function segRect(x1, y1, x2, y2, rx, ry, rw, rh) {
  const dx = x2 - x1, dy = y2 - y1;
  let tmin = 0, tmax = 1;
  if (Math.abs(dx) < 1e-9) {
    if (x1 < rx || x1 > rx + rw) return -1;
  } else {
    let t1 = (rx - x1) / dx, t2 = (rx + rw - x1) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  if (Math.abs(dy) < 1e-9) {
    if (y1 < ry || y1 > ry + rh) return -1;
  } else {
    let t1 = (ry - y1) / dy, t2 = (ry + rh - y1) / dy;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  return tmin;
}

function pointSegDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = clamp(t, 0, 1);
  return dist2(px, py, ax + dx * t, ay + dy * t);
}

function circleRectOverlap(cx, cy, cr, rx, ry, rw, rh) {
  const nx = clamp(cx, rx, rx + rw);
  const ny = clamp(cy, ry, ry + rh);
  return dist2(cx, cy, nx, ny) < cr * cr;
}

/* Push a circle out of an AABB. Returns null or corrected center. */
function resolveCircleRect(cx, cy, r, rx, ry, rw, rh) {
  const nx = clamp(cx, rx, rx + rw);
  const ny = clamp(cy, ry, ry + rh);
  let dx = cx - nx, dy = cy - ny;
  const d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return null;
  if (d2 < 1e-6) {
    const left = cx - rx, right = rx + rw - cx, top = cy - ry, bottom = ry + rh - cy;
    const m = Math.min(left, right, top, bottom);
    if (m === left) return { x: rx - r, y: cy };
    if (m === right) return { x: rx + rw + r, y: cy };
    if (m === top) return { x: cx, y: ry - r };
    return { x: cx, y: ry + rh + r };
  }
  const d = Math.sqrt(d2);
  return { x: nx + (dx / d) * r, y: ny + (dy / d) * r };
}

function resolveCircleCircle(cx, cy, r, ox, oy, or) {
  let dx = cx - ox, dy = cy - oy;
  let d = Math.hypot(dx, dy);
  const min = r + or;
  if (d >= min) return null;
  if (d < 1e-6) { dx = 1; dy = 0; d = 1; }
  return { x: ox + (dx / d) * min, y: oy + (dy / d) * min };
}

/* ---------- spatial hash for dynamic units ---------- */

class SpatialHash {
  constructor(cell = 96) {
    this.cell = cell;
    this.map = new Map();
  }
  clear() { this.map.clear(); }
  _key(cx, cy) { return (cx + 2048) * 8192 + (cy + 2048); }
  insert(obj, x, y) {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    const k = this._key(cx, cy);
    let arr = this.map.get(k);
    if (!arr) { arr = []; this.map.set(k, arr); }
    arr.push(obj);
  }
  query(x, y, r, cb) {
    const c = this.cell;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c);
    const y0 = Math.floor((y - r) / c), y1 = Math.floor((y + r) / c);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const arr = this.map.get(this._key(cx, cy));
        if (arr) for (let i = 0; i < arr.length; i++) cb(arr[i]);
      }
    }
  }
  queryRect(x1, y1, x2, y2, cb) {
    const c = this.cell;
    const x0 = Math.floor(Math.min(x1, x2) / c), x1c = Math.floor(Math.max(x1, x2) / c);
    const y0 = Math.floor(Math.min(y1, y2) / c), y1c = Math.floor(Math.max(y1, y2) / c);
    for (let cy = y0; cy <= y1c; cy++) {
      for (let cx = x0; cx <= x1c; cx++) {
        const arr = this.map.get(this._key(cx, cy));
        if (arr) for (let i = 0; i < arr.length; i++) cb(arr[i]);
      }
    }
  }
}

/* ---------- static obstacle index ---------- */

class ObstacleIndex {
  constructor(cell = 320) {
    this.cell = cell;
    this.map = new Map();
    this.stamp = 0;
    this._uid = 0;
  }
  add(o) {
    o._uid = ++this._uid;
    o._stamp = -1;
    if (o.shape === 'circle') {
      o.minX = o.x - o.r; o.maxX = o.x + o.r;
      o.minY = o.y - o.r; o.maxY = o.y + o.r;
    } else {
      o.minX = o.x; o.maxX = o.x + o.w;
      o.minY = o.y; o.maxY = o.y + o.h;
    }
    const c = this.cell;
    const x0 = Math.floor(o.minX / c), x1 = Math.floor(o.maxX / c);
    const y0 = Math.floor(o.minY / c), y1 = Math.floor(o.maxY / c);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const k = cx * 8192 + cy;
        let arr = this.map.get(k);
        if (!arr) { arr = []; this.map.set(k, arr); }
        arr.push(o);
      }
    }
  }
  _visit(x0, y0, x1, y1, cb) {
    this.stamp++;
    const st = this.stamp, c = this.cell;
    const cx0 = Math.floor(x0 / c), cx1 = Math.floor(x1 / c);
    const cy0 = Math.floor(y0 / c), cy1 = Math.floor(y1 / c);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const arr = this.map.get(cx * 8192 + cy);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const o = arr[i];
          if (o._stamp === st) continue;
          o._stamp = st;
          cb(o);
        }
      }
    }
  }
  _hitT(o, x1, y1, x2, y2) {
    return o.shape === 'circle'
      ? segCircle(x1, y1, x2, y2, o.x, o.y, o.r)
      : segRect(x1, y1, x2, y2, o.x, o.y, o.w, o.h);
  }
  lineClear(x1, y1, x2, y2) {
    let clear = true;
    this._visit(Math.min(x1, x2) - 4, Math.min(y1, y2) - 4, Math.max(x1, x2) + 4, Math.max(y1, y2) + 4, (o) => {
      if (!clear || !o.sightBlock) return;
      if (this._hitT(o, x1, y1, x2, y2) >= 0) clear = false;
    });
    return clear;
  }
  firstBulletHit(x1, y1, x2, y2) {
    let best = -1, bestO = null;
    this._visit(Math.min(x1, x2) - 4, Math.min(y1, y2) - 4, Math.max(x1, x2) + 4, Math.max(y1, y2) + 4, (o) => {
      if (!o.bulletBlock) return;
      const t = this._hitT(o, x1, y1, x2, y2);
      if (t >= 0 && (best < 0 || t < best)) { best = t; bestO = o; }
    });
    return bestO ? { t: best, obstacle: bestO } : null;
  }
  nearCircle(x, y, r, cb) {
    this._visit(x - r, y - r, x + r, y + r, cb);
  }
}

/* ---------- navigation grid + A* ---------- */

class NavGrid {
  constructor(w, h, cell, obstacles) {
    this.w = w; this.h = h; this.cell = cell;
    this.cols = Math.ceil(w / cell);
    this.rows = Math.ceil(h / cell);
    const n = this.cols * this.rows;
    this.blocked = new Uint8Array(n);
    this.g = new Float32Array(n);
    this.came = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.stamp = 0;
    for (const o of obstacles) if (o.moveBlock) this._mark(o);
  }
  _mark(o) {
    const pad = 10, c = this.cell;
    let x0, y0, x1, y1;
    if (o.shape === 'circle') {
      x0 = o.x - o.r - pad; x1 = o.x + o.r + pad;
      y0 = o.y - o.r - pad; y1 = o.y + o.r + pad;
    } else {
      x0 = o.x - pad; x1 = o.x + o.w + pad;
      y0 = o.y - pad; y1 = o.y + o.h + pad;
    }
    const cx0 = clamp(Math.floor(x0 / c), 0, this.cols - 1);
    const cx1 = clamp(Math.floor(x1 / c), 0, this.cols - 1);
    const cy0 = clamp(Math.floor(y0 / c), 0, this.rows - 1);
    const cy1 = clamp(Math.floor(y1 / c), 0, this.rows - 1);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++)
        this.blocked[cy * this.cols + cx] = 1;
  }
  cellOf(x, y) {
    const cx = clamp(Math.floor(x / this.cell), 0, this.cols - 1);
    const cy = clamp(Math.floor(y / this.cell), 0, this.rows - 1);
    return cy * this.cols + cx;
  }
  centerOf(i) {
    return { x: (i % this.cols + 0.5) * this.cell, y: ((i / this.cols) | 0) * this.cell + this.cell * 0.5 };
  }
  isBlockedAt(x, y) {
    if (x < 0 || y < 0 || x > this.w || y > this.h) return true;
    return this.blocked[this.cellOf(x, y)] === 1;
  }
  nearestFree(i) {
    if (!this.blocked[i]) return i;
    const cx = i % this.cols, cy = (i / this.cols) | 0;
    for (let r = 1; r <= 9; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx !== -r && dx !== r && dy !== -r && dy !== r) continue;
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= this.cols || ny >= this.rows) continue;
          const ni = ny * this.cols + nx;
          if (!this.blocked[ni]) return ni;
        }
      }
    }
    return i;
  }
  walkClear(x1, y1, x2, y2) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(2, Math.ceil(d / (this.cell * 0.45)));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      if (this.isBlockedAt(lerp(x1, x2, t), lerp(y1, y2, t))) return false;
    }
    return true;
  }
  findPath(sx, sy, tx, ty) {
    const cols = this.cols, rows = this.rows, blocked = this.blocked;
    let start = this.nearestFree(this.cellOf(sx, sy));
    let goal = this.nearestFree(this.cellOf(tx, ty));
    if (blocked[start] || blocked[goal]) return null;
    const st = ++this.stamp;
    const g = this.g, came = this.came, seen = this.seen, closed = this.closed;
    const goalCx = goal % cols, goalCy = (goal / cols) | 0;
    const heapI = [], heapF = [];
    const push = (i, f) => {
      heapI.push(i); heapF.push(f);
      let k = heapI.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heapF[p] <= heapF[k]) break;
        [heapI[p], heapI[k]] = [heapI[k], heapI[p]];
        [heapF[p], heapF[k]] = [heapF[k], heapF[p]];
        k = p;
      }
    };
    const pop = () => {
      const topI = heapI[0];
      const lastI = heapI.pop(), lastF = heapF.pop();
      if (heapI.length) {
        heapI[0] = lastI; heapF[0] = lastF;
        let k = 0, n = heapI.length;
        for (;;) {
          const l = k * 2 + 1, r = l + 1;
          let m = k;
          if (l < n && heapF[l] < heapF[m]) m = l;
          if (r < n && heapF[r] < heapF[m]) m = r;
          if (m === k) break;
          [heapI[k], heapI[m]] = [heapI[m], heapI[k]];
          [heapF[k], heapF[m]] = [heapF[m], heapF[k]];
          k = m;
        }
      }
      return topI;
    };
    seen[start] = st; g[start] = 0; came[start] = -1;
    push(start, 0);
    let found = false, guard = 0;
    while (heapI.length && guard++ < 9000) {
      const cur = pop();
      if (closed[cur] === st) continue;
      closed[cur] = st;
      if (cur === goal) { found = true; break; }
      const cx = cur % cols, cy = (cur / cols) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const ni = ny * cols + nx;
          if (blocked[ni] || closed[ni] === st) continue;
          if (dx && dy && (blocked[cy * cols + nx] || blocked[ny * cols + cx])) continue;
          const ng = g[cur] + (dx && dy ? 1.4142 : 1);
          if (seen[ni] === st && ng >= g[ni]) continue;
          seen[ni] = st; g[ni] = ng; came[ni] = cur;
          const hx = Math.abs(nx - goalCx), hy = Math.abs(ny - goalCy);
          push(ni, ng + (hx + hy) + (1.4142 - 2) * Math.min(hx, hy));
        }
      }
    }
    if (!found) return null;
    const pts = [];
    let cur = goal;
    while (cur !== -1) {
      pts.push(this.centerOf(cur));
      if (cur === start) break;
      cur = came[cur];
    }
    pts.reverse();
    return pts;
  }
}
