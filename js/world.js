'use strict';

/* ============================================================
   RUNNING FIRE — map generation & baked terrain
   ============================================================ */

const WORLD_W = 4800;
const WORLD_H = 3000;

const BASE_DATA = [
  { name: 'RIVERSIDE HQ', short: 'HQ',     x: 430,  y: 1640, r: 190, order: 0, owner: 0 },
  { name: 'QUARRY',       short: 'QUARRY', x: 1120, y: 980,  r: 175, order: 1, owner: 0 },
  { name: 'MILL TOWN',    short: 'MILL',   x: 1780, y: 1880, r: 195, order: 2, owner: -1 },
  { name: 'CROSSROADS',   short: 'XROADS', x: 2480, y: 1300, r: 185, order: 3, owner: -1 },
  { name: 'RAIL DEPOT',   short: 'DEPOT',  x: 3180, y: 1960, r: 190, order: 4, owner: -1 },
  { name: 'RIDGE CAMP',   short: 'RIDGE',  x: 3800, y: 1000, r: 175, order: 5, owner: 1 },
  { name: 'BLACKGATE HQ', short: 'BGATE',  x: 4400, y: 1650, r: 190, order: 6, owner: 1 },
];

const ROOF_STYLES = [
  { wall: '#4a4d44', roof: '#7d6a58', ridge: '#94806b', edge: '#5b4f43' },
  { wall: '#454b4a', roof: '#6f7474', ridge: '#878d8d', edge: '#545a5a' },
  { wall: '#51443d', roof: '#82584a', ridge: '#9a6d5c', edge: '#634238' },
  { wall: '#464a3e', roof: '#66705a', ridge: '#7f8a70', edge: '#525a48' },
];

const BASE_LAYOUTS = [
  [[-155,-155,120,78,0],[105,-195,92,118,1],[165,105,128,88,2],[-200,120,88,68,1],[-45,205,108,66,3]],
  [[-205,-95,148,58,1],[140,-185,118,70,2],[-70,190,158,78,0],[195,55,98,60,3],[-215,70,70,120,0]],
  [[-215,-120,138,88,2],[140,-200,98,78,0],[195,110,148,98,1],[-175,155,108,68,3],[-15,-265,178,88,1]],
  [[-185,-165,118,78,3],[155,-150,88,118,0],[-220,120,98,68,1],[175,135,128,88,2],[35,-235,80,58,2]],
  [[-205,-115,158,78,1],[145,-180,138,88,3],[190,105,108,78,0],[-135,175,148,58,2],[215,-20,64,110,1]],
  [[-175,-155,98,68,2],[130,-140,118,78,1],[-200,125,88,88,0],[160,155,128,78,3],[-30,215,98,58,1]],
  [[-145,-185,118,88,0],[125,-160,108,78,2],[-165,135,98,68,1],[145,125,138,88,3],[15,215,88,58,0]],
];

const ROAD_POINTS = [
  [250,1760],[430,1640],[620,1470],[830,1235],[1010,1080],[1120,980],
  [1295,1100],[1450,1375],[1605,1690],[1780,1880],[2000,1785],[2220,1565],
  [2385,1400],[2480,1300],[2705,1425],[2920,1685],[3095,1885],[3180,1960],
  [3405,1785],[3585,1480],[3720,1220],[3800,1000],[4010,1085],[4195,1355],
  [4310,1555],[4400,1650],[4600,1700],
];

function buildWorld(seed = 20241207) {
  const rng = mulberry32(seed);
  const rr = (a, b) => a + rng() * (b - a);

  const world = {
    w: WORLD_W, h: WORLD_H,
    bases: [], obstacles: [], props: [], trees: [], rocks: [], bushes: [],
    pickups: [], roads: [ROAD_POINTS.map((p) => ({ x: p[0], y: p[1] }))],
    terrain: null, minimapBg: null, nav: null, obstacleIndex: null,
  };

  world.bases = BASE_DATA.map((d, i) => ({
    ...d, id: i, startOwner: d.owner,
    capTeam: -1, capProgress: 0, flash: 0, underAttack: 0,
    garrison: [0, 0], spawnT: rr(2, 6),
  }));

  function addObstacle(o) {
    o.moveBlock = o.moveBlock !== false;
    o.bulletBlock = o.bulletBlock !== false;
    o.sightBlock = o.sightBlock !== false;
    o.uid = world.obstacles.length + 1;
    world.obstacles.push(o);
    return o;
  }
  world.addObstacle = addObstacle;

  function addBuilding(x, y, w, h, styleIdx, variant = 0) {
    const st = ROOF_STYLES[styleIdx % ROOF_STYLES.length];
    const b = addObstacle({
      kind: 'building', shape: 'rect', x, y, w, h,
      style: st, variant, shade: rr(0.9, 1.06),
    });
    world.props.push(b);
    return b;
  }

  function buildingOverlap(x, y, w, h, gap) {
    for (const o of world.obstacles) {
      if (o.kind !== 'building') continue;
      if (x < o.x + o.w + gap && x + w + gap > o.x && y < o.y + o.h + gap && y + h + gap > o.y) return true;
    }
    return false;
  }

  function distToRoads(x, y) {
    let best = 1e9;
    for (const road of world.roads) {
      for (let i = 0; i < road.length - 1; i++) {
        const d2v = pointSegDist2(x, y, road[i].x, road[i].y, road[i + 1].x, road[i + 1].y);
        if (d2v < best) best = d2v;
      }
    }
    return Math.sqrt(best);
  }

  function freeSpot(x, y, r) {
    if (x < 80 + r || y < 80 + r || x > WORLD_W - 80 - r || y > WORLD_H - 80 - r) return false;
    for (const o of world.obstacles) {
      if (!o.moveBlock) continue;
      if (o.shape === 'circle') {
        if (dist2(x, y, o.x, o.y) < (r + o.r + 6) ** 2) return false;
      } else if (circleRectOverlap(x, y, r + 6, o.x, o.y, o.w, o.h)) return false;
    }
    return true;
  }

  /* ---- base buildings ---- */
  world.bases.forEach((base, bi) => {
    const layout = BASE_LAYOUTS[bi];
    for (const [dx, dy, bw, bh, style] of layout) {
      const jx = rr(-10, 10), jy = rr(-10, 10);
      const x = base.x + dx + jx - bw / 2;
      const y = base.y + dy + jy - bh / 2;
      if (x < 40 || y < 40 || x + bw > WORLD_W - 40 || y + bh > WORLD_H - 40) continue;
      addBuilding(x, y, bw, bh, style, (rng() * 4) | 0);
    }
  });

  /* ---- scattered farms ---- */
  for (let i = 0; i < 11; i++) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const bw = rr(72, 128), bh = rr(54, 94);
      const x = rr(260, WORLD_W - 260 - bw);
      const y = rr(220, WORLD_H - 220 - bh);
      const cx = x + bw / 2, cy = y + bh / 2;
      if (distToRoads(cx, cy) < 115) continue;
      if (world.bases.some((b) => dist(cx, cy, b.x, b.y) < b.r + 95)) continue;
      if (buildingOverlap(x, y, bw, bh, 58)) continue;
      addBuilding(x, y, bw, bh, (rng() * 4) | 0, (rng() * 4) | 0);
      if (rng() < 0.5) {
        const sx = x + (rng() < 0.5 ? -78 : bw + 20), sy = y + rr(-10, bh * 0.4);
        if (sx > 100 && sy > 100 && !buildingOverlap(sx, sy, 56, 44, 26)) addBuilding(sx, sy, 56, 44, 2, 1);
      }
      break;
    }
  }

  /* ---- sandbags around front-line bases ---- */
  world.bases.forEach((base) => {
    if (base.startOwner === -1) return;
    const facing = base.startOwner === 0 ? 0 : Math.PI;
    const span = 2.5, count = 11;
    for (let i = 0; i < count; i++) {
      const a = facing - span / 2 + (span * i) / (count - 1) + rr(-0.03, 0.03);
      const rad = base.r * 0.76;
      const x = base.x + Math.cos(a) * rad;
      const y = base.y + Math.sin(a) * rad;
      let blocked = false;
      for (const o of world.obstacles) {
        if (o.kind === 'building' && circleRectOverlap(x, y, 22, o.x, o.y, o.w, o.h)) { blocked = true; break; }
      }
      if (blocked) continue;
      const o = addObstacle({
        kind: 'sandbag', shape: 'rect', x: x - 12, y: y - 12, w: 24, h: 24,
        rot: a + Math.PI / 2, sightBlock: false,
      });
      world.props.push(o);
    }
  });

  /* ---- crates at bases ---- */
  world.bases.forEach((base) => {
    for (let i = 0; i < 3; i++) {
      for (let attempt = 0; attempt < 40; attempt++) {
        const a = rr(0, TAU), rad = rr(55, base.r * 0.55);
        const x = base.x + Math.cos(a) * rad, y = base.y + Math.sin(a) * rad;
        if (!freeSpot(x, y, 16)) continue;
        const o = addObstacle({
          kind: 'crate', shape: 'rect', x: x - 13, y: y - 13, w: 26, h: 26,
          sightBlock: false, rot: rr(-0.2, 0.2), supply: rng() < 0.35,
        });
        world.props.push(o);
        break;
      }
    }
  });

  /* ---- abandoned cars on the road ---- */
  for (let i = 0; i < 6; i++) {
    const road = world.roads[0];
    const seg = randInt(8, road.length - 3);
    const t = rr(0.2, 0.8);
    const ax = road[seg].x, ay = road[seg].y;
    const bx = road[seg + 1].x, by = road[seg + 1].y;
    const ang = Math.atan2(by - ay, bx - ax);
    const off = rr(52, 92) * (rng() < 0.5 ? -1 : 1);
    const x = lerp(ax, bx, t) + Math.cos(ang + Math.PI / 2) * off;
    const y = lerp(ay, by, t) + Math.sin(ang + Math.PI / 2) * off;
    if (!freeSpot(x, y, 30)) continue;
    const w = Math.abs(Math.cos(ang)) * 46 + Math.abs(Math.sin(ang)) * 24;
    const h = Math.abs(Math.sin(ang)) * 46 + Math.abs(Math.cos(ang)) * 24;
    const o = addObstacle({
      kind: 'car', shape: 'rect', x: x - w / 2, y: y - h / 2, w, h,
      rot: ang, sightBlock: false, burnt: rng() < 0.4,
    });
    world.props.push(o);
  }

  /* ---- trees ---- */
  for (let i = 0; i < 300; i++) {
    const x = rr(70, WORLD_W - 70), y = rr(70, WORLD_H - 70);
    if (distToRoads(x, y) < 62) continue;
    if (world.bases.some((b) => dist(x, y, b.x, b.y) < b.r + 70)) continue;
    let bad = false;
    for (const o of world.obstacles) {
      if (o.kind !== 'building') continue;
      if (circleRectOverlap(x, y, 46, o.x, o.y, o.w, o.h)) { bad = true; break; }
    }
    if (bad) continue;
    if (world.trees.some((t) => dist2(x, y, t.x, t.y) < 42 * 42)) continue;
    const trunkR = rr(8, 12);
    const o = addObstacle({
      kind: 'tree', shape: 'circle', x, y, r: trunkR,
      sightBlock: true, bulletBlock: true,
    });
    const tree = {
      x, y, r: trunkR,
      crown: rr(28, 48), tint: rng(),
      rot: rr(0, TAU), skew: rr(0.85, 1.15), obstacle: o,
    };
    world.trees.push(tree);
  }

  /* ---- rocks ---- */
  for (let i = 0; i < 34; i++) {
    const x = rr(90, WORLD_W - 90), y = rr(90, WORLD_H - 90);
    if (distToRoads(x, y) < 70) continue;
    if (world.bases.some((b) => dist(x, y, b.x, b.y) < b.r + 55)) continue;
    if (!freeSpot(x, y, 16)) continue;
    const r = rr(10, 20);
    const o = addObstacle({
      kind: 'rock', shape: 'circle', x, y, r,
      sightBlock: false, rot: rr(0, TAU),
    });
    world.rocks.push(o);
  }

  /* ---- decorative bushes ---- */
  for (let i = 0; i < 220; i++) {
    const x = rr(60, WORLD_W - 60), y = rr(60, WORLD_H - 60);
    if (distToRoads(x, y) < 55) continue;
    let bad = false;
    for (const o of world.obstacles) {
      if (circleRectOverlap(x, y, 20, o.x, o.y, o.w, o.h)) { bad = true; break; }
    }
    if (bad) continue;
    world.bushes.push({ x, y, r: rr(7, 15), tone: rng() });
  }

  /* ---- pickups ---- */
  const PICK_TYPES = ['smg', 'sniper', 'medkit', 'grenades', 'smg', 'medkit'];
  world.bases.forEach((base, bi) => {
    for (let k = 0; k < 2; k++) {
      for (let attempt = 0; attempt < 30; attempt++) {
        const a = rr(0, TAU), rad = rr(55, base.r * 0.5);
        const x = base.x + Math.cos(a) * rad, y = base.y + Math.sin(a) * rad;
        if (!freeSpot(x, y, 18)) continue;
        world.pickups.push({
          x, y, type: PICK_TYPES[(bi + k) % PICK_TYPES.length],
          active: true, timer: 0, bob: rr(0, TAU),
        });
        break;
      }
    }
  });

  /* ---- physics indexes ---- */
  world.obstacleIndex = new ObstacleIndex(320);
  for (const o of world.obstacles) world.obstacleIndex.add(o);
  world.nav = new NavGrid(WORLD_W, WORLD_H, 50, world.obstacles);

  /* ---- bake terrain + minimap ---- */
  world.terrain = bakeTerrain(world, rng);
  world.minimapBg = bakeMinimap(world);

  return world;
}

/* ---------- drawing helpers ---------- */

function strokeSmooth(g, pts, close = false) {
  if (pts.length < 2) return;
  g.beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 2) { g.lineTo(pts[1].x, pts[1].y); return; }
  for (let i = 1; i < pts.length - 1; i++) {
    const xc = (pts[i].x + pts[i + 1].x) / 2;
    const yc = (pts[i].y + pts[i + 1].y) / 2;
    g.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
  }
  g.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  if (close) g.closePath();
}

function bakeTerrain(world, rng) {
  const S = 0.5;
  const cv = document.createElement('canvas');
  cv.width = Math.floor(world.w * S);
  cv.height = Math.floor(world.h * S);
  const g = cv.getContext('2d');
  g.scale(S, S);
  const rr = (a, b) => a + rng() * (b - a);

  g.fillStyle = '#6c7c4c';
  g.fillRect(0, 0, world.w, world.h);

  // large organic tonal patches
  const patchCols = ['#76884f', '#647645', '#7e8d57', '#5e6f41', '#71834e'];
  for (let i = 0; i < 90; i++) {
    const x = rr(0, world.w), y = rr(0, world.h), r = rr(120, 520);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, patchCols[(rng() * patchCols.length) | 0]);
    grd.addColorStop(1, 'rgba(108,124,76,0)');
    g.globalAlpha = rr(0.12, 0.32);
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  }
  g.globalAlpha = 1;

  // dry dirt patches
  for (let i = 0; i < 55; i++) {
    const x = rr(0, world.w), y = rr(0, world.h);
    g.save();
    g.translate(x, y);
    g.rotate(rr(0, TAU));
    g.globalAlpha = rr(0.06, 0.16);
    g.fillStyle = '#9a8a60';
    g.beginPath(); g.ellipse(0, 0, rr(60, 230), rr(35, 130), 0, 0, TAU); g.fill();
    g.restore();
  }
  g.globalAlpha = 1;

  // base dirt pads
  for (const base of world.bases) {
    const grd = g.createRadialGradient(base.x, base.y, base.r * 0.2, base.x, base.y, base.r + 45);
    grd.addColorStop(0, 'rgba(168,152,112,.95)');
    grd.addColorStop(0.7, 'rgba(152,137,100,.75)');
    grd.addColorStop(1, 'rgba(150,136,99,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(base.x, base.y, base.r + 45, 0, TAU); g.fill();
    // worn ring
    g.globalAlpha = 0.2;
    g.strokeStyle = '#6d6044';
    g.lineWidth = 14;
    g.beginPath(); g.arc(base.x, base.y, base.r * 0.72, 0, TAU); g.stroke();
    g.globalAlpha = 1;
  }

  // concrete under buildings
  for (const o of world.obstacles) {
    if (o.kind !== 'building') continue;
    g.fillStyle = 'rgba(128,126,112,.5)';
    g.fillRect(o.x - 8, o.y - 8, o.w + 16, o.h + 16);
    g.strokeStyle = 'rgba(84,82,70,.35)';
    g.lineWidth = 2;
    g.strokeRect(o.x - 8, o.y - 8, o.w + 16, o.h + 16);
  }

  // roads
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const road = world.roads[0];
  g.strokeStyle = '#6b6249';
  g.lineWidth = 104;
  strokeSmooth(g, road); g.stroke();
  g.strokeStyle = '#8b7f61';
  g.lineWidth = 88;
  strokeSmooth(g, road); g.stroke();
  g.strokeStyle = '#978a6b';
  g.lineWidth = 74;
  strokeSmooth(g, road); g.stroke();
  g.strokeStyle = 'rgba(107,99,78,.5)';
  g.lineWidth = 44;
  strokeSmooth(g, road); g.stroke();

  // road gravel speckles
  for (let i = 0; i < 2600; i++) {
    const t = rng();
    const fi = t * (road.length - 1);
    const i0 = Math.floor(fi), i1 = Math.min(road.length - 1, i0 + 1);
    const ft = fi - i0;
    const x = lerp(road[i0].x, road[i1].x, ft) + rr(-44, 44);
    const y = lerp(road[i0].y, road[i1].y, ft) + rr(-44, 44);
    g.fillStyle = rng() < 0.5 ? 'rgba(74,68,52,.28)' : 'rgba(176,164,132,.22)';
    g.fillRect(x, y, rr(1, 3), rr(1, 2));
  }

  // craters
  for (let i = 0; i < 30; i++) {
    const x = rr(150, world.w - 150), y = rr(150, world.h - 150);
    if (world.bases.some((b) => dist(x, y, b.x, b.y) < 80)) continue;
    const r = rr(18, 44);
    g.globalAlpha = 0.5;
    g.fillStyle = '#4d493b';
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    g.globalAlpha = 0.25;
    g.strokeStyle = '#2f2d24';
    g.lineWidth = 4;
    g.beginPath(); g.arc(x, y, r * 1.1, 0, TAU); g.stroke();
    g.globalAlpha = 1;
  }

  // grass detail
  for (let i = 0; i < 7000; i++) {
    const x = rr(0, world.w), y = rr(0, world.h);
    const light = rng() < 0.5;
    g.strokeStyle = light ? 'rgba(134,150,90,.5)' : 'rgba(74,88,52,.5)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + rr(-2, 2), y - rr(2, 5));
    g.stroke();
  }

  // scattered flowers / weeds
  for (let i = 0; i < 850; i++) {
    const x = rr(0, world.w), y = rr(0, world.h);
    g.fillStyle = rng() < 0.6 ? 'rgba(208,204,150,.45)' : 'rgba(196,188,110,.4)';
    g.fillRect(x, y, 1.6, 1.6);
  }

  // bushes
  for (const b of world.bushes) {
    g.globalAlpha = 0.85;
    g.fillStyle = b.tone < 0.5 ? '#4f6238' : '#586b3d';
    g.beginPath(); g.arc(b.x, b.y, b.r, 0, TAU); g.fill();
    g.globalAlpha = 0.5;
    g.fillStyle = '#6e8049';
    g.beginPath(); g.arc(b.x - b.r * 0.25, b.y - b.r * 0.3, b.r * 0.6, 0, TAU); g.fill();
    g.globalAlpha = 1;
  }

  // darken map edges
  const edge = 160;
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
    [0, 0, 0, edge, 0, 0, world.w, edge],
    [0, world.h - edge, 0, world.h, 0, world.h - edge, world.w, edge],
  ]) {
    const grd = g.createLinearGradient(x0, y0, x1, y1);
    grd.addColorStop(0, 'rgba(32,38,26,.55)');
    grd.addColorStop(1, 'rgba(32,38,26,0)');
    g.fillStyle = grd;
    g.fillRect(rx, ry, rw, rh);
  }
  for (const [x0, x1] of [[0, edge], [world.w - edge, world.w]]) {
    const grd = g.createLinearGradient(x0, 0, x1, 0);
    grd.addColorStop(0, 'rgba(32,38,26,.55)');
    grd.addColorStop(1, 'rgba(32,38,26,0)');
    g.fillStyle = grd;
    g.fillRect(x0, 0, edge, world.h);
  }

  return cv;
}

function bakeMinimap(world) {
  const cv = document.createElement('canvas');
  cv.width = 280; cv.height = 175;
  const g = cv.getContext('2d');
  g.drawImage(world.terrain, 0, 0, 280, 175);
  g.fillStyle = 'rgba(8,12,8,.38)';
  g.fillRect(0, 0, 280, 175);
  return cv;
}
