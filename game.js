// RIO MOST WANTED — Linha Amarela
// Corrida arcade estilo NFS Most Wanted (PS2) sobre vias reais do Rio (OSM).
// Módulos: look.js (luz/céu/pós), env.js (relevo, água, prédios, ruas e
// vegetação reais), corridor.js (pista e mobiliário), carmodels.js (carros).
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';
import { createLook, QUALITY, defaultQuality } from './look.js';
import { createEnv } from './env.js';
import { createCorridor } from './corridor.js';
import { makePlayerCar, makeTrafficCar, makeMoto, makePoliceCar, setCarEnv, setCarEnvIntensity } from './carmodels.js';

// perfis reais de elevação, túneis, pontes e saídas por rota (env_profiles.py)
const RENV = await (await fetch('env/routes.json', { cache: 'no-cache' })).json();

window.__GAME_OK__ = true;

// Versão do JOGO (mecânica). BUMPAR a cada mudança de funcionamento que afete
// os tempos — isso reseta todos os leaderboards e ghosts automaticamente
// (a versão faz parte da chave de armazenamento; chaves de versões antigas
// são apagadas no boot). Também é o que aparece no rodapé do menu.
const GAME_VERSION = 'POL-9.4';
{
  const tag = document.getElementById('buildtag');
  if (tag) tag.textContent = 'build ' + GAME_VERSION;
  // limpa leaderboards/ghosts de versões anteriores (mecânica mudou)
  for (const key of Object.keys(localStorage))
    if ((key.startsWith('rmw_lb') || key.startsWith('rmw_ghost')) &&
        !key.includes('::v' + GAME_VERSION + '::'))
      localStorage.removeItem(key);
}

// ================================================================ rotas

function buildRouteData(rd, ri) {
  const rx = RENV.r[ri];
  // densifica a polilinha para segmentos <= 25 m
  const src = rd.pts;
  const pts = [];
  for (let i = 0; i < src.length - 1; i++) {
    const [ax, az, at, aln, abr, aonc] = src[i], [bx, bz, bt] = src[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / 25));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      pts.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t,
                 tun: at && bt ? 1 : (k > 0 ? (at || bt) : at),
                 ln: aln || 3, br: abr || 0, onc: aonc || 0 });
    }
  }
  const last = src[src.length - 1];
  pts.push({ x: last[0], z: last[1], tun: last[2], ln: last[3] || 3,
             br: last[4] || 0, onc: last[5] || 0 });
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  // largura real: faixas próprias + contramão (mão dupla colada), taper suave
  const rawHalf = pts.map(p => (p.ln + p.onc) * 1.8 + 0.6);
  for (const p of pts) p.ownOff = p.onc * 1.8; // centro do lado próprio
  for (let i = 0; i < pts.length; i++) {
    let sum = 0, cnt = 0;
    for (let k = Math.max(0, i - 3); k <= Math.min(pts.length - 1, i + 3); k++) { sum += rawHalf[k]; cnt++; }
    pts[i].half = sum / cnt;
    // o rail visível fica em half+0.8; carro (meia-largura ~0.93) encosta nele
    pts[i].wall = pts[i].half - 0.1;
  }
  // elevação REAL do terreno (Copernicus), com cortes, aterros, viadutos e túneis.
  // É só visual: a física continua plana, então os tempos não mudam.
  const cumY = []; { let y = 0; for (const d of rx.y) cumY.push((y += d) / 10); }
  const yAt = s => { const u = Math.min(cumY.length - 1.001, s / RENV.step), i = u | 0; return cumY[i] + (cumY[Math.min(i + 1, cumY.length - 1)] - cumY[i]) * (u - i); };
  const dentro = (L, s) => L.some(q => s >= q[0] && s < q[1]);
  for (let i = 0; i < pts.length; i++) {
    const m = i < pts.length - 1 ? (cum[i] + cum[i + 1]) / 2 : cum[i];
    pts[i].y = yAt(cum[i]); pts[i].tun = dentro(rx.tun, m) ? 1 : 0; pts[i].br = !pts[i].tun && dentro(rx.br, m) ? 1 : 0;
  }
  for (let i = 1; i < pts.length; i++) { // passagem curta com cotovelo na boca: fica aberta (a testa de concreto cobria a pista)
    if (!pts[i].tun || pts[i - 1].tun) continue; let j = i; while (j < pts.length - 1 && pts[j].tun) j++;
    const hd = k => Math.atan2(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z), vira = k => k < 1 || k > pts.length - 2 ? 0 : Math.abs(Math.atan2(Math.sin(hd(k) - hd(k - 1)), Math.cos(hd(k) - hd(k - 1))));
    if (cum[j] - cum[i] < 70 && Math.max(vira(i), vira(j)) > .6) { for (let k = i; k < j; k++) pts[k].tun = 0; }
  }
  for (let i = 0; i < pts.length; i++) { // rampa (m/m) suavizada, p/ inclinar carro e câmera
    const a = Math.max(0, i - 1), b = Math.min(pts.length - 1, i + 1); pts[i].g = (pts[b].y - pts[a].y) / Math.max(1, cum[b] - cum[a]);
  }
  // normais por ponto (mitra) para deslocamentos laterais
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(pts.length - 1, i + 1)];
    let dx = p1.x - p0.x, dz = p1.z - p0.z;
    const L = Math.hypot(dx, dz) || 1;
    pts[i].nx = -dz / L; pts[i].nz = dx / L; // aponta para a direita
  }
  // perfil de pilotagem ideal: velocidade máxima por curvatura (vcurve) e o
  // teto de aproximação com frenagem antecipada (vapp) — usado pela polícia
  // (piloto perfeito) e pela calibração do contra-relógio
  const BRAKE = 22; // m/s^2 de frenagem do piloto ideal
  for (let i = 0; i < pts.length; i++) {
    let R = 5000;
    if (i > 0 && i < pts.length - 1) {
      const h1 = Math.atan2(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
      const h0 = Math.atan2(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      let dh = Math.abs(h1 - h0);
      if (dh > Math.PI) dh = 2 * Math.PI - dh;
      const ds = (cum[i + 1] - cum[i - 1]) / 2;
      R = Math.max(8, ds / Math.max(1e-4, dh));
    }
    pts[i].vcurve = Math.sqrt(13 * R); // aderência lateral ~1.3g
  }
  pts[pts.length - 1].vapp = pts[pts.length - 1].vcurve;
  for (let i = pts.length - 2; i >= 0; i--) {
    const ds = cum[i + 1] - cum[i];
    pts[i].vapp = Math.min(pts[i].vcurve,
      Math.sqrt(pts[i + 1].vapp * pts[i + 1].vapp + 2 * BRAKE * ds));
  }
  return { pts, cum, total: cum[cum.length - 1],
           from: rd.from, to: rd.to, exits: rx.exits,
           tunnels: rd.tunnels || [], toll: rd.toll || null,
           names: rd.names || [] };
}

const ROUTES = MAP_DATA.routes.map(buildRouteData);
let ROUTE = ROUTES[0]; // rota ativa (selecionada no menu)

function offsetRoute(i, off) {
  const p = ROUTE.pts[i];
  return [p.x + p.nx * off, p.z + p.nz * off];
}

function routeSample(s) {
  s = Math.max(0, Math.min(ROUTE.total - 0.01, s));
  let lo = 0, hi = ROUTE.cum.length - 1;
  while (lo < hi - 1) { const m = (lo + hi) >> 1; if (ROUTE.cum[m] <= s) lo = m; else hi = m; }
  const a = ROUTE.pts[lo], b = ROUTE.pts[lo + 1];
  const seg = ROUTE.cum[lo + 1] - ROUTE.cum[lo];
  const t = seg > 0 ? (s - ROUTE.cum[lo]) / seg : 0;
  let dx = b.x - a.x, dz = b.z - a.z;
  const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t,
           y: a.y + (b.y - a.y) * t, dx, dz, tun: a.tun, g: a.g + (b.g - a.g) * t, idx: lo };
}

// ponto mais próximo na rota (busca local; penaliza saltos de índice para
// não pular para o ramo errado onde a rota cruza perto de si mesma)
function routeClosest(px, pz, hint) {
  const P = ROUTE.pts, n = P.length;
  let best = { d2: 1e18, cost: 1e18 };
  const lo = Math.max(0, hint - 14), hi = Math.min(n - 2, hint + 14);
  for (let i = lo; i <= hi; i++) {
    const ax = P[i].x, az = P[i].z, bx = P[i + 1].x, bz = P[i + 1].z;
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
    let t = L2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + dx * t, qz = az + dz * t;
    const d2 = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
    const salto = Math.max(0, Math.abs(i - hint) - 8);
    const cost = d2 + salto * salto * 9;
    if (cost < best.cost) {
      const L = Math.sqrt(L2) || 1;
      best = { d2, cost, idx: i, t, s: ROUTE.cum[i] + L * t,
               dx: dx / L, dz: dz / L, qx, qz,
               y: P[i].y + (P[i + 1].y - P[i].y) * t,
               g: P[i].g + (P[i + 1].g - P[i].g) * t, tun: P[i].tun };
    }
  }
  const rX = -best.dz, rZ = best.dx;
  best.lat = (px - best.qx) * rX + (pz - best.qz) * rZ;
  best.rX = rX; best.rZ = rZ;
  return best;
}

// ================================================================ cena
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, 60000);
const gfxSalvo = parseInt(localStorage.getItem('rmw_gfx'), 10);
let gfxIdx = QUALITY[gfxSalvo] ? gfxSalvo : defaultQuality();
const look = createLook(document.getElementById('game'), scene, camera, gfxIdx);
setCarEnv(look.env);
const env = await createEnv({ scene, look, quality: () => QUALITY[gfxIdx] });
const COR = createCorridor({ scene, look, env, MAP_DATA });
let corridor = null; // { group, gatePool, buildGate }

// amostra de uma rota específica (usada na construção de corredores)
function sampleOf(R, s) {
  s = Math.max(0, Math.min(R.total - 0.01, s));
  let lo = 0, hi = R.cum.length - 1;
  while (lo < hi - 1) { const m = (lo + hi) >> 1; if (R.cum[m] <= s) lo = m; else hi = m; }
  const a = R.pts[lo], b = R.pts[lo + 1];
  const seg = R.cum[lo + 1] - R.cum[lo];
  const t = seg > 0 ? (s - R.cum[lo]) / seg : 0;
  let dx = b.x - a.x, dz = b.z - a.z;
  const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t,
           y: a.y + (b.y - a.y) * t, dx, dz, idx: lo };
}

function selectRoute(R) {
  if (ROUTE === R && corridor) return;
  if (corridor) for (const g of corridor.gatePool) { COR.group.remove(g.grp); g.grp.traverse(o => { if (o.geometry) { o.geometry.dispose(); o.material.dispose(); } }); }
  ROUTE = R;
  env.setRoute(R); COR.setRoute(R);
  const gatePool = [];
  for (let s = 1400; s < R.total - 600; s += 1500) gatePool.push(COR.buildGate(s, 0xffd34d));
  corridor = { group: COR.group, gatePool, buildGate: COR.buildGate };
  mundoPronto = false;
  bakeRouteOverlay();
}

// ================================================================ carros
const CARS = [
  { name: 'Fiat Uno Mille', cat: 'POPULAR · 155 km/h · ágil', color: 0xdfdfd6,
    vmax: 43, acc: 8.5, yaw: 1.2, grip: 8.2, body: [1.55, 0.66, 3.6], cab: [1.42, 0.5, 1.7, -0.05] },
  { name: 'Renault Kwid', cat: 'POPULAR · 160 km/h · compacto', color: 0xd4622a,
    vmax: 44.5, acc: 9, yaw: 1.18, grip: 8.0, body: [1.6, 0.7, 3.68], cab: [1.45, 0.42, 1.6, 0.05] },
  { name: 'Honda WR-V', cat: 'SUV COMPACTO · 172 km/h', color: 0x8a8f96,
    vmax: 48, acc: 9.6, yaw: 1.08, grip: 7.6, body: [1.73, 0.74, 3.95], cab: [1.55, 0.45, 1.9, 0.0] },
  { name: 'VW Gol GTI', cat: 'POPULAR TURBO · 195 km/h', color: 0xb01818,
    vmax: 54, acc: 11, yaw: 1.1, grip: 7.8, body: [1.65, 0.56, 3.9], cab: [1.5, 0.46, 1.8, -0.15] },
  { name: 'Honda HR-V', cat: 'SUV · 197 km/h', color: 0x2e3640,
    vmax: 54.5, acc: 10.8, yaw: 1.02, grip: 7.4, body: [1.79, 0.76, 4.34], cab: [1.6, 0.46, 2.1, -0.05] },
  { name: 'Chevrolet Opala SS', cat: 'MUSCLE BR · 215 km/h · traseira solta', color: 0x1c1e22,
    vmax: 60, acc: 12, yaw: 0.85, grip: 5.6, body: [1.9, 0.55, 4.9], cab: [1.62, 0.45, 2.2, -0.2] },
  { name: 'Honda Civic Si', cat: 'TUNER · 235 km/h', color: 0xe8b820,
    vmax: 65, acc: 13, yaw: 1.05, grip: 7.6, body: [1.75, 0.5, 4.4], cab: [1.55, 0.45, 2.0, -0.2], spoiler: true },
  { name: 'BMW M3 GTR', cat: 'MOST WANTED · 280 km/h', color: 0xd8dde4,
    vmax: 78, acc: 14.5, yaw: 1.0, grip: 7.5, body: [1.85, 0.52, 4.5], cab: [1.6, 0.46, 2.1, -0.25], spoiler: true, stripes: true },
  { name: 'Porsche 911 Turbo', cat: 'SUPER · 305 km/h', color: 0xc8cdd6,
    vmax: 85, acc: 16, yaw: 0.95, grip: 7.2, body: [1.82, 0.46, 4.3], cab: [1.5, 0.4, 1.9, -0.35], spoiler: true },
];
let carIdx = Math.min(CARS.length - 1, parseInt(localStorage.getItem('rmw_car') || '7', 10) || 0);
let spec = CARS[carIdx];

function buildPlayerCar(s) { const g = makePlayerCar(s); g.rotation.order = 'YXZ'; return g; }

let car = buildPlayerCar(spec);
scene.add(car);

function applyCar() {
  spec = CARS[carIdx];
  const px = car.position.x, py = car.position.y, pz = car.position.z, ry = car.rotation.y;
  scene.remove(car);
  car = buildPlayerCar(spec);
  car.position.set(px, py, pz);
  car.rotation.y = ry;
  scene.add(car);
  localStorage.setItem('rmw_car', String(carIdx));
}

// ================================================================ tráfego
const TRAF_LEVELS = [
  { n: 'LEVE', d: 'madrugada — pista quase livre', c: 14 },
  { n: 'MÉDIO', d: 'o padrão fora do horário de pico', c: 32 },
  { n: 'PESADO', d: 'fim de tarde na Linha Amarela', c: 55 },
  { n: 'CAÓTICO', d: 'véspera de feriado com chuva', c: 80 },
];
let trafIdx = Math.min(TRAF_LEVELS.length - 1, parseInt(localStorage.getItem('rmw_traf') || '1', 10) || 0);
const TRAFFIC_MAX = 80;

let trafPh1 = Math.random() * 9, trafPh2 = Math.random() * 9;
function densityAt(s) {
  return 0.22 + 0.78 * (0.5 + 0.5 * Math.sin(s * 0.0011 + trafPh1))
              * (0.55 + 0.45 * Math.sin(s * 0.00037 + trafPh2));
}
function randomTrafficS(lo, hi) {
  for (let k = 0; k < 14; k++) {
    const s = lo + Math.random() * (hi - lo);
    if (Math.random() < densityAt(s)) return s;
  }
  return lo + Math.random() * (hi - lo);
}

// velocidades: média igual à antiga, mas com mais variação entre veículos
const carSpeed = () => 20.5 + (Math.random() * 12 - 6);   // 14,5–26,5 m/s
const motoSpeed = () => 27 + (Math.random() * 10 - 5);    // 22–32 m/s (mais rápidas)

const traffic = [];
for (let i = 0; i < TRAFFIC_MAX; i++) {
  const moto = i % 6 === 5; // ~1 moto a cada 6 veículos
  const mesh = moto ? makeMoto(i) : makeTrafficCar(i);
  mesh.rotation.order = 'YXZ';
  mesh.visible = false;
  scene.add(mesh);
  traffic.push({
    mesh, active: false, s: 0, moto,
    li: (Math.random() * 5) | 0,
    off: null,
    chT: 4 + Math.random() * 10,
    v: moto ? motoSpeed() : carSpeed(),
  });
}

// offset lateral do veículo t no ponto idx (null = sentido inexistente)
// motos andam no CORREDOR: a divisa entre faixas do próprio sentido
function laneOffset(t, idx) {
  const p = ROUTE.pts[idx];
  const L = p.ln + p.onc;
  if (t.moto) {
    if (p.ln >= 2) {
      const k = p.onc + 1 + Math.min(t.li, p.ln - 2); // divisa entre faixas próprias
      return (k - L / 2) * 3.6;
    }
    // faixa única: moto anda na faixa mesmo
    return (p.onc - (L - 1) / 2) * 3.6;
  }
  if (t.dir < 0) {
    if (p.onc === 0) return null; // mão única: contramão não existe aqui
    const k = Math.min(t.li, p.onc - 1);
    return (k - (L - 1) / 2) * 3.6;
  }
  const k = p.onc + Math.min(t.li, p.ln - 1);
  return (k - (L - 1) / 2) * 3.6;
}

function respawnTraffic(t, playerS) {
  t.s = randomTrafficS(playerS + 300, playerS + 1900);
  if (t.s > ROUTE.total - 100) t.s = randomTrafficS(150, 650);
  // em trechos de mão dupla, parte do tráfego vem na contramão (motos não)
  const idx = sampleOf(ROUTE, t.s).idx;
  t.dir = (!t.moto && ROUTE.pts[idx].onc > 0 && Math.random() < 0.45) ? -1 : 1;
  t.li = (Math.random() * 5) | 0;
  t.off = null;
  t.chT = 4 + Math.random() * 10;
  t.v = t.moto ? motoSpeed() : carSpeed();
  t.wreck = null;
  t.mesh.rotation.set(0, 0, 0);
}

function stepTraffic(dt, playerS) {
  for (const t of traffic) {
    if (!t.active) continue;
    if (t.wreck) {
      const w = t.wreck; w.t += dt;
      w.wy -= 13 * dt;
      w.y = Math.max(0, w.y + w.wy * dt);
      if (w.y === 0 && w.wy < 0) w.wy = -w.wy * 0.38;
      w.vx *= Math.exp(-1.5 * dt); w.vz *= Math.exp(-1.5 * dt);
      t.mesh.position.x += w.vx * dt;
      t.mesh.position.z += w.vz * dt;
      const cc = routeClosest(t.mesh.position.x, t.mesh.position.z, sampleOf(ROUTE, t.s).idx);
      const wl = ROUTE.pts[cc.idx].wall - 0.4;
      if (Math.abs(cc.lat) > wl) {
        const over = Math.abs(cc.lat) - wl, sg = Math.sign(cc.lat);
        t.mesh.position.x -= cc.rX * sg * over;
        t.mesh.position.z -= cc.rZ * sg * over;
        const vl = w.vx * cc.rX + w.vz * cc.rZ;
        w.vx -= cc.rX * vl * 1.5; w.vz -= cc.rZ * vl * 1.5;
      }
      const dec = Math.exp(-0.85 * w.t);
      t.mesh.rotation.x += w.rx * dt * dec;
      t.mesh.rotation.z += w.rz * dt * dec;
      const lift = 0.95 * Math.max(Math.abs(Math.sin(t.mesh.rotation.x)),
                                   Math.abs(Math.sin(t.mesh.rotation.z)));
      t.mesh.position.y = cc.y + w.y + lift;
      if (w.t > 6 || t.s < playerS - 900) respawnTraffic(t, playerS);
      continue;
    }
    let v = t.v;
    if (ROUTE.toll !== null && t.dir > 0) {
      const dToll = t.s < ROUTE.toll ? ROUTE.toll - t.s : t.s - ROUTE.toll - 40;
      if (dToll > -40 && dToll < 240) v = Math.min(v, 6 + Math.max(0, dToll) / 240 * 19);
    }
    t.s += v * dt * (t.dir || 1);
    if (t.s > ROUTE.total - 60 || t.s < 60 ||
        (t.dir > 0 && t.s < playerS - 900) || (t.dir < 0 && t.s < playerS - 300)) {
      respawnTraffic(t, playerS);
    }
    const c = routeSample(t.s);
    t.chT -= dt;
    if (t.chT <= 0) {
      t.chT = 5 + Math.random() * 11;
      if (Math.random() < 0.6) {
        const p = ROUTE.pts[c.idx];
        const max = t.moto ? p.ln - 2 : (t.dir < 0 ? p.onc : p.ln) - 1;
        const cur = Math.min(t.li, Math.max(0, max));
        t.li = Math.max(0, Math.min(Math.max(0, max), cur + (Math.random() < 0.5 ? -1 : 1)));
      }
    }
    const alvo = laneOffset(t, c.idx);
    if (alvo === null) { respawnTraffic(t, playerS); continue; }
    if (t.off === null) t.off = alvo;
    t.off += (alvo - t.off) * Math.min(1, 1.6 * dt);
    t.mesh.position.set(c.x + -c.dz * t.off, c.y, c.z + c.dx * t.off);
    t.mesh.rotation.y = Math.atan2(c.dx, c.dz) - (alvo - t.off) * 0.06
      + (t.dir < 0 ? Math.PI : 0);
    t.mesh.rotation.x = -Math.atan(c.g) * (t.dir < 0 ? -1 : 1);
    t.mesh.visible = Math.abs(t.s - playerS) < 1500; // além disso é menor que 1 pixel
  }
}

// ================================================================ polícia
const POLICE_MAX = 4;
function buildPoliceCar() { const g = makePoliceCar(); g.rotation.order = 'YXZ'; return g; }
const policeCars = [];
for (let i = 0; i < POLICE_MAX; i++) {
  const mesh = buildPoliceCar();
  mesh.visible = false;
  scene.add(mesh);
  policeCars.push({ mesh, active: false, s: 0, v: 0, off: 0 });
}
let pursuit = null;

// parâmetros da fuga (distância ao longo da rota, em metros)
// IMPORTANTE: o spawn máximo precisa ficar bem abaixo de ESCAPE_DIST, senão a
// viatura nasce longe o bastante para a fuga disparar sem você abrir distância.
// A margem (ESCAPE_DIST - spawn) só se fecha pilotando: no MW a polícia iguala
// sua vmax, então só nitro em estirada longa vence; nos níveis fáceis ela é
// mais lenta e você abre na própria reta.
const ESCAPE_DIST = 340, ESCAPE_HOLD = 3.0; // > spawn máx (290): sem fuga por spawn
const CATCH_DIST = 8, CATCH_HOLD = 3.6;

function startPursuit(playerS) {
  if (!policeOn || state !== 'race') return;
  const want = pursuit ? Math.min(POLICE_MAX, pursuit.n + 1) : 2;
  const fresh = !pursuit;
  const isMW = diffIdx === DIFF_LEVELS.length - 1;
  if (fresh) {
    pursuit = { t: 0, escapeT: 0, catchT: 0, n: 0, grace: 0 };
    pursuit.grace = 4.0;
  } else if (!isMW) {
    // só no MOST WANTED a batida durante a fuga NÃO dá folga; nos demais níveis
    // qualquer batida reativa o tempo de recuperação (polícia desacelera)
    pursuit.grace = 4.0;
  }
  pursuit.escapeT = 0;
  const polF = DIFF_LEVELS[diffIdx].pol;
  const polVmax = spec.vmax * polF;
  for (const pc of policeCars) {
    if (pursuit.n >= want) break;
    if (pc.active) continue;
    pc.active = true; pc.mesh.visible = true;
    // novas batidas: a viatura entra mais perto (você já está lento).
    // teto (290) < ESCAPE_DIST (340) para o spawn nunca virar fuga sozinho;
    // o grace segura o gap durante a recuperação, então não precisa nascer longe
    const back = fresh ? 230 + Math.random() * 60
                       : 120 + Math.random() * 60;
    pc.s = Math.max(20, playerS - back);
    pc.v = polF * Math.min(spec.vmax, ROUTE.pts[routeSample(pc.s).idx].vapp);
    pc.off = 0;
    pursuit.n++;
  }
  showMsg('A POLÍCIA ESTÁ ATRÁS DE VOCÊ!', 1.6);
  document.getElementById('heat').style.display = 'block';
}

function endPursuit(escaped) {
  if (!pursuit) return;
  pursuit = null;
  for (const pc of policeCars) { pc.active = false; pc.mesh.visible = false; }
  document.getElementById('heat').style.display = 'none';
  if (escaped) { showMsg('VOCÊ DESPISTOU A POLÍCIA!', 1.8); cpSound(); }
  if (actx) sirenGain.gain.setTargetAtTime(0, actx.currentTime, 0.25);
}

// ritmo de um piloto ideal em pc.s (vmax do seu carro, freando p/ as curvas
// à frente), escalado pelo fator da dificuldade: MW = ideal pleno; níveis
// menores ficam proporcionalmente mais lentos em TUDO (reta e curva)
function idealSpeedAt(s, polF) {
  const i = routeSample(s).idx;
  return polF * Math.min(spec.vmax, ROUTE.pts[i].vapp);
}

function stepPolice(dt, playerS, playerLat, playerSpd) {
  if (!pursuit || state !== 'race') return;
  pursuit.t += dt;
  pursuit.grace = Math.max(0, pursuit.grace - dt);
  // a polícia é um piloto perfeito num carro IGUAL ao seu, sem nitro
  const polF = DIFF_LEVELS[diffIdx].pol;
  const polVmax = spec.vmax * polF;
  // piloto perfeito: anda no ritmo ideal das curvas, MAS nunca mais devagar que
  // você (até o teto dele). Assim você não ganha distância "cortando" curva
  // melhor que ela — só com velocidade de ponta maior (níveis fáceis) ou nitro.
  const keepUp = Math.min(playerSpd, polVmax);
  let nearGap = 1e9, pcNear = 0; // menor distância ao longo da rota até uma viatura
  for (const pc of policeCars) {
    if (!pc.active) continue;
    let target = Math.max(idealSpeedAt(pc.s, polF), keepUp);
    // durante a recuperação da batida (grace), a viatura NÃO fecha distância:
    // anda no seu ritmo e preserva o gap, te dando tempo de acelerar de volta.
    // Sem isso ela chega a toda enquanto você está lento e prende na hora.
    if (pursuit.grace > 0) target = Math.min(target, playerSpd + 2);
    if (pc.v < target)
      pc.v = Math.min(target, pc.v + spec.acc * 1.2 * Math.max(0.25, 1 - pc.v / polVmax) * dt);
    else
      pc.v = Math.max(target, pc.v - 24 * dt); // frenagem para a curva
    pc.s += pc.v * dt;
    pc.s = Math.min(pc.s, playerS + 3);           // não ultrapassa: encurrala
    if (pc.s > ROUTE.total - 25) pc.s = ROUTE.total - 25;
    const c = routeSample(pc.s);
    pc.off += (playerLat - pc.off) * Math.min(1, 1.5 * dt);
    const wl = ROUTE.pts[c.idx].wall - 0.6;
    pc.off = Math.max(-wl, Math.min(wl, pc.off));
    pc.mesh.position.set(c.x + -c.dz * pc.off, c.y, c.z + c.dx * pc.off);
    pc.mesh.rotation.y = Math.atan2(c.dx, c.dz);
    const ph = Math.floor(performance.now() / 120) % 2;
    pc.mesh.userData.red.visible = ph === 0;
    pc.mesh.userData.blue.visible = ph === 1;
    const g = playerS - pc.s;
    if (g < nearGap) { nearGap = g; pcNear = pc.v; }
    // contato físico: a viatura encostada te segura
    const d = Math.hypot(pc.mesh.position.x - player.x, pc.mesh.position.z - player.z);
    if (d < 3.4 && pursuit.grace <= 0) { player.vx *= 0.99; player.vz *= 0.99; }
  }
  pursuit.nearGap = nearGap;
  pursuit.pcSpd = pcNear; // velocidade da viatura mais próxima
  pursuit.playerSpd = playerSpd;
  // prisão e fuga decididas pela distância ao longo da rota (sem elástico):
  // só o nitro abre vantagem; bater/desacelerar deixa a polícia colar
  if (pursuit.grace <= 0 && nearGap < CATCH_DIST) pursuit.catchT += dt;
  else pursuit.catchT = Math.max(0, pursuit.catchT - dt * 0.7);
  if (pursuit.grace <= 0 && nearGap > ESCAPE_DIST && playerSpd > 12) pursuit.escapeT += dt;
  else pursuit.escapeT = Math.max(0, pursuit.escapeT - dt * 0.35);
  updateSiren(Math.max(0.15, 1 - nearGap / 380));
  if (pursuit.escapeT > ESCAPE_HOLD) {
    endPursuit(true);
  } else if (pursuit.catchT > CATCH_HOLD) {
    endPursuit(false);
    state = 'fail';
    document.getElementById('failTitle').textContent = 'VOCÊ FOI PRESO';
    document.getElementById('failSub').textContent = 'A POLÍCIA TE CERCOU NA FUGA';
    document.getElementById('fail').style.display = 'flex';
    document.getElementById('distfail').textContent =
      `VOCÊ PERCORREU ${((playerS - raceS0) / 1000).toFixed(1)} KM DE ${raceKm()} KM`;
  }
}

// ================================================================ trajetos
// pontos de largada/chegada: 3 terminais + pontos intermediários nomeados
const RACE_POINTS = (() => {
  const terms = [...new Set(ROUTES.flatMap(R => [R.from, R.to]))];
  const list = terms.map(n => ({ n, terminal: true }));
  for (const p of (MAP_DATA.points || []))
    list.push({ n: p.n, xz: p.p, terminal: false });
  return list;
})();

// posição s de um ponto numa rota (null se não pertence)
function pointS(R, pt) {
  if (pt.terminal) {
    if (R.from === pt.n) return 0;
    if (R.to === pt.n) return R.total;
    return null;
  }
  let bd = 1e18, bs = null;
  for (let i = 0; i < R.pts.length; i += 2) {
    const dx = R.pts[i].x - pt.xz[0], dz = R.pts[i].z - pt.xz[1];
    const d = dx * dx + dz * dz;
    if (d < bd) { bd = d; bs = R.cum[i]; }
  }
  return Math.sqrt(bd) < 130 ? bs : null;
}
// cache: s de cada ponto em cada rota
for (const R of ROUTES) R.pointS = RACE_POINTS.map(pt => pointS(R, pt));

function resolveRace(iStart, iEnd) {
  if (iStart === iEnd) return null;
  let best = null;
  for (const R of ROUTES) {
    const sA = R.pointS[iStart], sB = R.pointS[iEnd];
    if (sA === null || sB === null || sB - sA < 1500) continue;
    if (!best || (sB - sA) < best.dist)
      best = { R, sA, sB, dist: sB - sA };
  }
  return best;
}

let wpStart = 0, wpEnd = 0;
{
  const sN = localStorage.getItem('rmw_startn'), eN = localStorage.getItem('rmw_endn');
  wpStart = Math.max(0, RACE_POINTS.findIndex(p => p.n === sN));
  wpEnd = Math.max(0, RACE_POINTS.findIndex(p => p.n === eN));
  if (!resolveRace(wpStart, wpEnd)) {
    wpStart = RACE_POINTS.findIndex(p => p.n === 'Recreio');
    wpEnd = RACE_POINTS.findIndex(p => p.n === 'Fundão');
    if (wpStart < 0) wpStart = 0;
    if (wpEnd < 0) wpEnd = 1;
  }
}
let accelAuto = localStorage.getItem('rmw_auto') === '1';
let policeOn = localStorage.getItem('rmw_police') !== '0';
// m   = margem sobre o tempo ideal simulado do SEU carro (0 = sem relógio)
// pol = velocidade-teto da polícia como fração do SEU vmax (1.0 = igual, MW)
//       a polícia pilota perfeitamente e freia nas curvas, mas não tem nitro
const DIFF_LEVELS = [
  { n: 'PASSEIO', d: 'sem contra-relógio — só você, a pista e a polícia', m: 0, pol: 0.72 },
  { n: 'FÁCIL', d: 'checkpoints folgados, polícia mais lenta', m: 1.55, pol: 0.80 },
  { n: 'NORMAL', d: 'o equilíbrio padrão', m: 1.32, pol: 0.87 },
  { n: 'DIFÍCIL', d: 'pé embaixo o tempo todo', m: 1.16, pol: 0.94 },
  { n: 'MOST WANTED', d: 'polícia com a sua máxima — só o nitro te salva', m: 1.04, pol: 1.0 },
];
let diffIdx = Math.min(DIFF_LEVELS.length - 1, parseInt(localStorage.getItem('rmw_diff') || '2', 10) || 0);

// ================================================================ corrida
// simula o "tempo ideal" do carro escolhido no trecho: perfil de velocidade
// limitado por curvatura (freia nas curvas bruscas), aceleração/vmax do carro
// e atrasado pelo fluxo de tráfego — cada checkpoint ganha o tempo justo
function computePace(spawnS, fimS) {
  const P = ROUTE.pts, C = ROUTE.cum;
  const i0 = Math.max(0, routeSample(spawnS).idx);
  const i1 = Math.min(P.length - 1, routeSample(fimS).idx + 1);
  const n = i1 - i0 + 1;
  if (n < 2) return { tAt: () => 0 };
  const vlim = new Array(n);
  for (let k = 0; k < n; k++)
    vlim[k] = Math.min(spec.vmax, P[i0 + k].vcurve); // curvatura pré-computada
  const v = new Array(n);
  v[0] = 8;
  for (let k = 1; k < n; k++) {
    const ds = C[i0 + k] - C[i0 + k - 1];
    const a = spec.acc * Math.max(0.18, 1 - v[k - 1] / spec.vmax);
    v[k] = Math.min(vlim[k], Math.sqrt(v[k - 1] * v[k - 1] + 2 * a * ds));
  }
  for (let k = n - 2; k >= 0; k--) {
    const ds = C[i0 + k + 1] - C[i0 + k];
    v[k] = Math.min(v[k], Math.sqrt(v[k + 1] * v[k + 1] + 2 * 20 * ds));
  }
  const tf = [0.05, 0.10, 0.18, 0.28][trafIdx];
  const cum = new Array(n);
  cum[0] = 0;
  for (let k = 1; k < n; k++) {
    const ds = C[i0 + k] - C[i0 + k - 1];
    const vm = Math.max(3, (v[k] + v[k - 1]) / 2);
    cum[k] = cum[k - 1] + ds / vm * (1 + tf * densityAt(C[i0 + k]));
  }
  const tAt = s => {
    s = Math.max(C[i0], Math.min(C[i1], s));
    let lo = 0, hi = n - 1;
    while (lo < hi - 1) { const m2 = (lo + hi) >> 1; if (C[i0 + m2] <= s) lo = m2; else hi = m2; }
    const ds = C[i0 + lo + 1] - C[i0 + lo] || 1;
    return cum[lo] + (cum[lo + 1] - cum[lo]) * ((s - C[i0 + lo]) / ds);
  };
  return { tAt };
}
let cpGrants = [];     // tempo concedido ao cruzar cada checkpoint
let noTimer = false;   // PASSEIO: sem contra-relógio
let cps = [], activeGates = [], finishS = 1, raceS0 = 0;
function raceKm() {
  return ((finishS - raceS0) / 1000).toFixed(1).replace('.', ',');
}

const NOS_ARM = 50; // % de carga necessária para ARMAR o nitro (anti-feathering)
const player = {
  x: 0, z: 0, h: 0, vx: 0, vz: 0, hint: 0,
  nos: 100, steer: 0, nosArmed: false,
};
let stunT = 0, stunSpin = 0, crashImmunity = 0;
let state = 'intro';
let timeLeft = 55, raceTime = 0, nextCp = 0, countT = 0;
let camMode = 0, muted = false, paused = false;
let DEBUG = false; // HUD de monitoramento da perseguição (F2 ou B alterna)
let finishGate = null;

function resetGame() {
  const race = resolveRace(wpStart, wpEnd);
  if (!race) return;
  for (const k in keys) keys[k] = false; // teclas do menu não vazam p/ corrida
  selectRoute(race.R);
  mundoPronto = false; // confere (ou monta) o cenário da largada
  raceS0 = Math.max(0, race.sA);
  finishS = Math.min(race.sB, ROUTE.total - 120);
  const spawnS = raceS0 + 40;
  cps = []; activeGates = [];
  for (const g of corridor.gatePool) {
    const dentro = g.s > spawnS + 800 && g.s < finishS - 500;
    g.grp.visible = dentro;
    g.passado = false;
    if (dentro) { cps.push(g.s); activeGates.push(g); }
  }
  if (finishGate) {
    corridor.group.remove(finishGate.grp);
    finishGate.grp.traverse(o => { if (o.geometry) { o.geometry.dispose(); o.material.dispose(); } });
  }
  finishGate = corridor.buildGate(finishS, 0x66ff7a);

  const c = routeSample(spawnS);
  const own = ROUTE.pts[c.idx].ownOff; // em mão dupla, nasce no lado próprio
  player.x = c.x + -c.dz * own; player.z = c.z + c.dx * own;
  player.h = Math.atan2(c.dx, c.dz);
  player.vx = player.vz = 0;
  player.hint = c.idx; player.nos = 100; player.steer = 0; player.nosArmed = false;
  camPos.set(player.x - Math.sin(player.h) * 9, c.y + 4, player.z - Math.cos(player.h) * 9);
  raceTime = 0; nextCp = 0;
  stunT = 0; stunSpin = 0; crashImmunity = 0;
  trafPh1 = Math.random() * 9; trafPh2 = Math.random() * 9;
  // contra-relógio calibrado por trecho/carro/tráfego (após sortear as fases)
  noTimer = DIFF_LEVELS[diffIdx].m === 0;
  cpGrants = [];
  if (noTimer) {
    timeLeft = 0;
  } else {
    const margin = DIFF_LEVELS[diffIdx].m;
    const pace = computePace(spawnS, finishS);
    const marks = [...cps, finishS];
    timeLeft = Math.max(8, (pace.tAt(marks[0]) - pace.tAt(spawnS)) * margin + 4);
    for (let i = 0; i < cps.length; i++)
      cpGrants.push(Math.max(5, Math.round(
        (pace.tAt(marks[i + 1]) - pace.tAt(marks[i])) * margin)));
  }
  const nAtivos = TRAF_LEVELS[trafIdx].c;
  const tLo = raceS0 + 120, tHi = Math.min(finishS + 800, ROUTE.total - 150);
  traffic.forEach((t, i) => {
    t.active = i < nAtivos;
    t.mesh.visible = t.active;
    t.s = randomTrafficS(tLo, tHi);
    const idx = sampleOf(ROUTE, t.s).idx;
    t.dir = (!t.moto && ROUTE.pts[idx].onc > 0 && Math.random() < 0.45) ? -1 : 1;
    t.li = (Math.random() * 5) | 0;
    t.v = t.moto ? motoSpeed() : carSpeed();
    t.off = null;
    t.wreck = null;
    t.mesh.rotation.set(0, 0, 0);
    t.mesh.position.y = 0;
    if (!t.active) t.mesh.position.set(0, -50, 0);
  });
  endPursuit(false);
  ghostRec = []; ghostRecT = 0;
  loadGhost();
  hideTelas();
  state = 'count'; countT = 3.5;
}

// ================================================================ ghost
// sombra do melhor tempo já corrido neste cenário exato
let ghostRec = [], ghostRecT = 0;
let ghostData = null, ghostCar = null, ghostIdx = 0;

function ghostKey() { return 'rmw_ghost::' + lbKey(); } // lbKey já traz a versão

function loadGhost() {
  try { ghostData = JSON.parse(localStorage.getItem(ghostKey())); }
  catch (e) { ghostData = null; }
  if (ghostCar) { scene.remove(ghostCar); ghostCar = null; }
  ghostIdx = 0;
  if (ghostData && ghostData.smp && ghostData.smp.length > 1) {
    ghostCar = buildPlayerCar(CARS[ghostData.car] || spec);
    ghostCar.traverse(o => {
      if (o.material) {
        o.material = o.material.clone();
        o.material.transparent = true;
        o.material.opacity = 0.38;
        o.material.depthWrite = false;
      }
    });
    scene.add(ghostCar);
  } else {
    ghostData = null;
  }
}

function stepGhost() {
  if (!ghostCar || !ghostData) return;
  const smp = ghostData.smp;
  const t = raceTime;
  while (ghostIdx < smp.length - 2 && smp[ghostIdx + 1][0] <= t) ghostIdx++;
  const a = smp[ghostIdx], b = smp[Math.min(ghostIdx + 1, smp.length - 1)];
  const f = b[0] > a[0] ? Math.min(1, (t - a[0]) / (b[0] - a[0])) : 0;
  const s = a[1] + (b[1] - a[1]) * f;
  const lat = a[2] + (b[2] - a[2]) * f;
  const c = routeSample(s);
  ghostCar.position.set(c.x + -c.dz * lat, c.y, c.z + c.dx * lat);
  ghostCar.rotation.y = Math.atan2(c.dx, c.dz); ghostCar.rotation.x = -Math.atan(c.g);
}

function maybeSaveGhost() {
  const bestT = ghostData ? ghostData.t : Infinity;
  if (raceTime >= bestT || ghostRec.length < 3) return;
  let smp = ghostRec;
  while (smp.length > 2600) smp = smp.filter((_, i) => i % 2 === 0);
  try {
    localStorage.setItem(ghostKey(),
      JSON.stringify({ t: +raceTime.toFixed(1), car: carIdx, smp }));
  } catch (e) { /* localStorage cheio: segue sem ghost */ }
}

function backToMenu() {
  endPursuit(false);
  state = 'intro';
  hideTelas();
  document.getElementById('intro').style.display = 'flex';
  document.getElementById('nameRow').style.display = 'none';
  player.vx = player.vz = 0;
  renderMenu();
  renderLBs();
}

function hideTelas() {
  paused = false;
  for (const id of ['intro', 'fim', 'fail', 'pause'])
    document.getElementById(id).style.display = 'none';
}

// ================================================================ menu / leaderboard
let menuRow = 0;
const MENU_ROWS = ['rowCar', 'rowTraf', 'rowAcc', 'rowPol', 'rowDiff', 'rowStart', 'rowEnd', 'rowGfx'];
function renderMenu() {
  document.getElementById('carName').textContent = CARS[carIdx].name;
  document.getElementById('carDesc').textContent = CARS[carIdx].cat;
  document.getElementById('trafName').textContent = TRAF_LEVELS[trafIdx].n;
  document.getElementById('trafDesc').textContent = TRAF_LEVELS[trafIdx].d;
  document.getElementById('accName').textContent = accelAuto ? 'AUTOMÁTICA' : 'MANUAL';
  document.getElementById('accDesc').textContent = accelAuto
    ? 'o carro acelera sozinho — S/↓ freia' : 'segure W/↑ para acelerar';
  document.getElementById('polName').textContent = policeOn ? 'ATIVADA' : 'DESATIVADA';
  document.getElementById('polDesc').textContent = policeOn
    ? 'bateu em alguém? fuja da viatura ou seja preso' : 'corra em paz, sem sirenes';
  const dl = DIFF_LEVELS[diffIdx];
  document.getElementById('diffName').textContent = dl.n;
  document.getElementById('diffDesc').textContent = dl.d +
    (dl.m ? ` · ${Math.round((dl.m - 1) * 100)}% de folga sobre o tempo ideal` : '');
  document.getElementById('gfxName').textContent = QUALITY[gfxIdx].n;
  document.getElementById('gfxDesc').textContent = QUALITY[gfxIdx].d;
  document.getElementById('startName').textContent = RACE_POINTS[wpStart].n;
  document.getElementById('endName').textContent = RACE_POINTS[wpEnd].n;
  const race = resolveRace(wpStart, wpEnd);
  document.getElementById('endDesc').textContent = race
    ? (race.dist / 1000).toFixed(1).replace('.', ',') + ' km de corrida'
    : 'trajeto indisponível';
  MENU_ROWS.forEach((id, i) =>
    document.getElementById(id).className = 'mrow' + (menuRow === i ? ' sel' : ''));
}

// agrupado por carro + trânsito + trajeto + polícia + dificuldade
// (prefixo novo: leaderboards antigos ficam órfãos = "limpos")
function lbKey() {
  // o token ::v<GAME_VERSION>:: faz a versão da mecânica fazer parte da chave,
  // então qualquer bump de versão reseta os leaderboards (e os ghosts)
  return 'rmw_lb::v' + GAME_VERSION + '::' + CARS[carIdx].name + '::' + TRAF_LEVELS[trafIdx].n +
    '::' + RACE_POINTS[wpStart].n + '>' + RACE_POINTS[wpEnd].n +
    '::POL' + (policeOn ? 1 : 0) + '::' + DIFF_LEVELS[diffIdx].n;
}
function loadLB() {
  try { return JSON.parse(localStorage.getItem(lbKey())) || []; }
  catch (e) { return []; }
}
function fmtT(t) {
  const m = Math.floor(t / 60);
  return m + ':' + (t % 60).toFixed(1).padStart(4, '0');
}
function renderLBs(hl) {
  const lb = loadLB();
  const titulo = `<b>MAIS PROCURADOS &mdash; ${CARS[carIdx].name.toUpperCase()} &middot; ${TRAF_LEVELS[trafIdx].n} &middot; ${RACE_POINTS[wpStart].n.toUpperCase()} &rarr; ${RACE_POINTS[wpEnd].n.toUpperCase()} &middot; ${policeOn ? 'COM' : 'SEM'} POL&Iacute;CIA &middot; ${DIFF_LEVELS[diffIdx].n}</b><br>`;
  const html = lb.length
    ? titulo + lb.map((e, i) =>
        `<span class="${hl !== undefined && Math.abs(e.t - hl) < 0.05 ? 'me' : ''}">` +
        `${i + 1}. ${e.name} &mdash; ${fmtT(e.t)}</span>`).join('<br>')
    : titulo + '<span style="opacity:.5">ainda sem tempos — seja o primeiro</span>';
  document.getElementById('lbIntro').innerHTML = html;
  document.getElementById('lbWin').innerHTML = html;
}
function submitName() {
  const inp = document.getElementById('nameInput');
  const name = (inp.value.trim() || 'PILOTO').toUpperCase().slice(0, 12);
  const lb = loadLB();
  lb.push({ name, t: +raceTime.toFixed(1) });
  lb.sort((a, b) => a.t - b.t);
  localStorage.setItem(lbKey(), JSON.stringify(lb.slice(0, 5)));
  document.getElementById('nameRow').style.display = 'none';
  renderLBs(raceTime);
}
document.getElementById('nameInput').addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.code === 'Enter') submitName();
});

// ================================================================ entrada
const keys = {};
addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return;
  keys[e.code] = true;
  if (state === 'intro') {
    if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      menuRow = (menuRow + MENU_ROWS.length - 1) % MENU_ROWS.length; renderMenu();
    }
    if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      menuRow = (menuRow + 1) % MENU_ROWS.length; renderMenu();
    }
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'KeyA' || e.code === 'KeyD') {
      const d = (e.code === 'ArrowLeft' || e.code === 'KeyA') ? -1 : 1;
      const nP = RACE_POINTS.length;
      if (menuRow === 0) { carIdx = (carIdx + d + CARS.length) % CARS.length; applyCar(); }
      else if (menuRow === 1) {
        trafIdx = (trafIdx + d + TRAF_LEVELS.length) % TRAF_LEVELS.length;
        localStorage.setItem('rmw_traf', String(trafIdx));
      } else if (menuRow === 2) {
        accelAuto = !accelAuto;
        localStorage.setItem('rmw_auto', accelAuto ? '1' : '0');
      } else if (menuRow === 3) {
        policeOn = !policeOn;
        localStorage.setItem('rmw_police', policeOn ? '1' : '0');
      } else if (menuRow === 4) {
        diffIdx = (diffIdx + d + DIFF_LEVELS.length) % DIFF_LEVELS.length;
        localStorage.setItem('rmw_diff', String(diffIdx));
      } else if (menuRow === 5) {
        // próxima largada que tenha alguma chegada válida
        for (let k = 0; k < nP; k++) {
          wpStart = (wpStart + d + nP) % nP;
          if (RACE_POINTS.some((_, j) => resolveRace(wpStart, j))) break;
        }
        if (!resolveRace(wpStart, wpEnd)) {
          for (let k = 0; k < nP; k++) {
            wpEnd = (wpEnd + 1) % nP;
            if (resolveRace(wpStart, wpEnd)) break;
          }
        }
        localStorage.setItem('rmw_startn', RACE_POINTS[wpStart].n);
        localStorage.setItem('rmw_endn', RACE_POINTS[wpEnd].n);
      } else if (menuRow === 6) {
        for (let k = 0; k < nP; k++) {
          wpEnd = (wpEnd + d + nP) % nP;
          if (resolveRace(wpStart, wpEnd)) break;
        }
        localStorage.setItem('rmw_endn', RACE_POINTS[wpEnd].n);
      } else if (menuRow === 7) {
        gfxIdx = (gfxIdx + d + QUALITY.length) % QUALITY.length;
        localStorage.setItem('rmw_gfx', String(gfxIdx));
        look.setQuality(gfxIdx); env.applyQuality();
      }
      renderMenu();
      renderLBs();
    }
  }
  if (e.code === 'Escape' && state !== 'intro') backToMenu();
  if (e.code === 'Enter' && state === 'intro') { initAudio(); resetGame(); }
  if (e.code === 'KeyR' && state !== 'intro') { initAudio(); resetGame(); }
  if (e.code === 'KeyC') camMode = 1 - camMode;
  if (e.code === 'KeyM') muted = !muted;
  if (e.code === 'KeyP' && state === 'race') {
    paused = !paused;
    document.getElementById('pause').style.display = paused ? 'flex' : 'none';
    if (paused && actx) { // silencia motor e sirene na pausa
      oscGain.gain.setTargetAtTime(0, actx.currentTime, 0.05);
      if (sirenGain) sirenGain.gain.setTargetAtTime(0, actx.currentTime, 0.05);
    }
  }
  if (e.code === 'F2' || e.code === 'KeyB') { // DEBUG: monitor da perseguição
    DEBUG = !DEBUG;
    document.getElementById('dbg').style.display = DEBUG ? 'block' : 'none';
    e.preventDefault();
  }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => keys[e.code] = false);

// ================================================================ som
let actx = null, osc = null, oscGain = null, sirenOsc = null, sirenGain = null;
function initAudio() {
  if (actx) return;
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    osc = actx.createOscillator(); osc.type = 'sawtooth';
    const filt = actx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 900;
    oscGain = actx.createGain(); oscGain.gain.value = 0;
    osc.connect(filt); filt.connect(oscGain); oscGain.connect(actx.destination);
    osc.start();
    sirenOsc = actx.createOscillator(); sirenOsc.type = 'square';
    const sf = actx.createBiquadFilter(); sf.type = 'lowpass'; sf.frequency.value = 2200;
    sirenGain = actx.createGain(); sirenGain.gain.value = 0;
    sirenOsc.connect(sf); sf.connect(sirenGain); sirenGain.connect(actx.destination);
    sirenOsc.start();
  } catch (e) { /* sem áudio */ }
}
function updateAudio(speed, nosOn) {
  if (!actx) return;
  const gearStep = spec.vmax / 6;
  const gear = Math.min(5, Math.floor(Math.abs(speed) / gearStep));
  const rpm = (Math.abs(speed) - gear * gearStep) / gearStep;
  // em velocidade de cruzeiro (vmax sem nitro) o motor "assenta" e fica baixo
  const cruise = !nosOn && Math.abs(speed) > spec.vmax * 0.93 ? 0.42 : 1;
  osc.frequency.setTargetAtTime(64 + rpm * 150 + gear * 10 + (nosOn ? 30 : 0), actx.currentTime, 0.05);
  oscGain.gain.setTargetAtTime(muted || state === 'intro' ? 0
    : (0.045 + rpm * 0.05 + Math.abs(speed) * 0.0006) * cruise, actx.currentTime, 0.08);
}
function updateSiren(intensity) {
  if (!actx || !sirenOsc) return;
  const t = performance.now() / 1000;
  sirenOsc.frequency.setTargetAtTime((Math.floor(t * 2.4) % 2) ? 950 : 640,
    actx.currentTime, 0.03);
  sirenGain.gain.setTargetAtTime(muted ? 0 : intensity * 0.085, actx.currentTime, 0.1);
}
function crashSound() {
  if (!actx || muted) return;
  const len = actx.sampleRate * 0.35;
  const buf = actx.createBuffer(1, len, actx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++)
    ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
  const src = actx.createBufferSource(); src.buffer = buf;
  const f = actx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700;
  const g = actx.createGain(); g.gain.value = 0.5;
  src.connect(f); f.connect(g); g.connect(actx.destination);
  src.start();
}
function cpSound() {
  if (!actx || muted) return;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = 'square'; o.frequency.value = 880;
  g.gain.setValueAtTime(0.08, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.25);
  o.connect(g); g.connect(actx.destination);
  o.start(); o.stop(actx.currentTime + 0.25);
}

// ================================================================ HUD
const elVel = document.querySelector('#vel .num');
const elNos = document.getElementById('nosfill');
const elTempo = document.getElementById('tempo');
const elCp = document.getElementById('cpinfo');
const elMsg = document.getElementById('msg');
const elFlash = document.getElementById('flash');
const elLocal = document.getElementById('local');
let msgT = 0;
function showMsg(t, dur = 1.6) {
  elMsg.textContent = t; elMsg.style.opacity = 1; msgT = dur;
}
function flash() {
  elFlash.style.opacity = 1;
  setTimeout(() => elFlash.style.opacity = 0, 120);
}

const PLACES = MAP_DATA.places || [];
let localT = 0, localName = '';
function roadNameAt(s) {
  const N = ROUTE.names;
  if (!N || !N.length) return '';
  let lo = 0;
  for (let i = 0; i < N.length; i++) { if (N[i][0] <= s) lo = i; else break; }
  return N[lo][1].replace('Engenheiro', 'Eng.').replace('Arquiteto', 'Arq.');
}
function updateLocal(dt, s) {
  localT -= dt;
  if (localT > 0) return;
  localT = 0.4;
  const road = roadNameAt(s).toUpperCase();         // rua/estrada atual
  let bairro = '';                                  // bairro mais próximo
  let bd = 2600, best = null;
  for (const p of PLACES) {
    const d = Math.hypot(p.p[0] - player.x, p.p[1] - player.z);
    if (d < bd) { bd = d; best = p; }
  }
  if (best) bairro = best.n.toUpperCase();
  const key = road + '|' + bairro;
  if (key !== localName) {
    localName = key;
    const loc = (bairro ? bairro + ' · ' : '') + 'RIO DE JANEIRO';
    elLocal.innerHTML = (road ? '<span class="road">' + road + '</span>' : '') +
      '<span class="loc">' + loc + '</span>';
  }
}

// ================================================================ minimapa
const mm = document.getElementById('minimapa');
const mmCtx = mm.getContext('2d');
const mmBase = document.createElement('canvas');
const mmFull = document.createElement('canvas');
const MM = (() => {
  let minX = 1e18, maxX = -1e18, minZ = 1e18, maxZ = -1e18;
  for (const R of ROUTES)
    for (const p of R.pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
  minX -= 3000; maxX += 3000; minZ -= 3000; maxZ += 3000;
  const ext = Math.max(maxX - minX, maxZ - minZ);
  const SIZE = 3400;
  mmBase.width = mmBase.height = SIZE;
  mmFull.width = mmFull.height = SIZE;
  const sc = SIZE / ext;
  const toPx = (x, z) => [(x - minX) * sc, (z - minZ) * sc];
  const ctx = mmBase.getContext('2d');
  ctx.fillStyle = '#10140f'; ctx.fillRect(0, 0, SIZE, SIZE);
  { // fundo: mar, lagoas, mata e cidade reais
    const F = env.FAR, n = F.meta.nx - 1, m = F.meta.nz - 1, c = document.createElement('canvas'); c.width = n; c.height = m;
    const x = c.getContext('2d'), d = x.createImageData(n, m);
    for (let i = 0; i < n * m; i++) { const t = F.w[i] / 255, u = F.w[n * m + i] / 255, w = F.w[2 * n * m + i] / 255, h = Math.min(1, F.H[((i / n) | 0) * (n + 1) + i % n] / 900);
      d.data[i * 4] = 26 + u * 26 - t * 6 + h * 26 - w * 14; d.data[i * 4 + 1] = 34 + u * 14 + t * 8 + h * 22 + w * 14; d.data[i * 4 + 2] = 24 + u * 20 - t * 4 + h * 14 + w * 42; d.data[i * 4 + 3] = 255; }
    x.putImageData(d, 0, 0); const [ax, ay] = toPx(env.IDX.x0 * env.TS, env.IDX.z0 * env.TS); ctx.drawImage(c, ax, ay, n * 256 * sc, m * 256 * sc);
  }
  const ROADC = { lk: '#4a4e4c', pr: '#585d5b', tr: '#6d7270', mw: '#8a8f8c', la: '#8a7a40' };
  for (const pass of ['pr', 'lk', 'tr', 'mw', 'la']) {
    ctx.strokeStyle = ROADC[pass];
    ctx.lineWidth = pass === 'pr' ? 1.1 : 1.8;
    ctx.beginPath();
    for (const rd of MAP_DATA.roads) {
      if (rd.t !== pass) continue;
      const [x0, z0] = toPx(rd.p[0][0], rd.p[0][1]);
      ctx.moveTo(x0, z0);
      for (let i = 1; i < rd.p.length; i++) {
        const [x, z] = toPx(rd.p[i][0], rd.p[i][1]);
        ctx.lineTo(x, z);
      }
    }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.font = '13px Arial';
  for (const lb of MAP_DATA.labels) {
    const [x, z] = toPx(lb.p[0], lb.p[1]);
    ctx.fillText(lb.n, x + 4, z - 4);
  }
  ctx.textAlign = 'center';
  ctx.font = 'bold 12px Arial';
  for (const p of PLACES) {
    if (!['suburb', 'town', 'village'].includes(p.t)) continue;
    const [x, z] = toPx(p.p[0], p.p[1]);
    ctx.fillStyle = 'rgba(0,0,0,.6)';
    ctx.fillText(p.n, x + 1, z + 1);
    ctx.fillStyle = 'rgba(240,230,195,.92)';
    ctx.fillText(p.n, x, z);
  }
  ctx.textAlign = 'left';
  return { toPx, sc };
})();

function bakeRouteOverlay() {
  const ctx = mmFull.getContext('2d');
  ctx.clearRect(0, 0, mmFull.width, mmFull.height);
  ctx.drawImage(mmBase, 0, 0);
  ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3.2; ctx.beginPath();
  const [x0, z0] = MM.toPx(ROUTE.pts[0].x, ROUTE.pts[0].z);
  ctx.moveTo(x0, z0);
  for (let i = 1; i < ROUTE.pts.length; i += 2) {
    const [x, z] = MM.toPx(ROUTE.pts[i].x, ROUTE.pts[i].z);
    ctx.lineTo(x, z);
  }
  ctx.stroke();
}

function drawMinimap() {
  const [px, pz] = MM.toPx(player.x, player.z);
  const W = 240;
  mmCtx.clearRect(0, 0, W, W);
  mmCtx.drawImage(mmFull, px - W / 2, pz - W / 2, W, W, 0, 0, W, W);
  const cpS = nextCp < cps.length ? cps[nextCp] : finishS;
  const c = routeSample(cpS);
  const [cx, cz] = MM.toPx(c.x, c.z);
  if (Math.floor(performance.now() / 350) % 2 === 0) {
    mmCtx.fillStyle = nextCp < cps.length ? '#ffd34d' : '#66ff7a';
    mmCtx.beginPath();
    mmCtx.arc(cx - px + W / 2, cz - pz + W / 2, 5, 0, Math.PI * 2);
    mmCtx.fill();
  }
  mmCtx.save();
  mmCtx.translate(W / 2, W / 2);
  mmCtx.rotate(Math.PI - player.h);
  mmCtx.fillStyle = '#ff9a20';
  mmCtx.beginPath();
  mmCtx.moveTo(0, -8); mmCtx.lineTo(5.5, 6); mmCtx.lineTo(-5.5, 6);
  mmCtx.closePath(); mmCtx.fill();
  mmCtx.restore();
}

// ================================================================ física
function stepPlayer(dt) {
  const VMAX = spec.vmax, VMAX_NOS = spec.vmax + 13;
  const fX = Math.sin(player.h), fZ = Math.cos(player.h);
  const rX = fZ, rZ = -fX;
  let fwd = player.vx * fX + player.vz * fZ;
  let lat = player.vx * rX + player.vz * rZ;

  const stunned = stunT > 0;
  const dn = !stunned && (keys.KeyS || keys.ArrowDown);
  const up = !stunned && (keys.KeyW || keys.ArrowUp ||
    (accelAuto && state === 'race' && !dn));
  const lf = !stunned && (keys.KeyA || keys.ArrowLeft);
  const rt = !stunned && (keys.KeyD || keys.ArrowRight);
  const hb = !stunned && keys.Space;
  // nitro travado (anti-feathering): só ARMA quando carrega até NOS_ARM%; uma
  // vez armado pode usar até zerar; ao esvaziar, desarma e recarrega do zero
  const wantNos = !stunned && (keys.ShiftLeft || keys.ShiftRight) && fwd > 5 && state === 'race';
  if (!player.nosArmed && wantNos && player.nos >= NOS_ARM) player.nosArmed = true;
  const nosOn = player.nosArmed && wantNos && player.nos > 0;
  if (stunned) {
    stunT -= dt;
    player.h += stunSpin * dt;
    stunSpin *= Math.exp(-2.5 * dt);
    fwd *= Math.exp(-1.4 * dt);
  }
  if (crashImmunity > 0) crashImmunity -= dt;

  const vmax = nosOn ? VMAX_NOS : VMAX;
  if (state === 'race') {
    if (up && fwd < vmax) fwd = Math.min(vmax, fwd + (nosOn ? spec.acc * 1.8 : spec.acc) * Math.max(0.15, 1 - fwd / vmax) * dt);
    if (dn) fwd -= (fwd > 0.5 ? 26 : 9) * dt;
    if (!up && !dn) fwd -= Math.sign(fwd) * 1.1 * dt;
    // a sobre-velocidade do nitro desce bem devagar (coast ~2.5 m/s²): ela
    // PERSISTE alguns segundos após o tanque, então o nitro abre distância de
    // verdade e a fuga fica possível. Cortar na hora (como antes) zerava o ganho.
    if (fwd > vmax) fwd = Math.max(vmax, fwd - 2.5 * dt);
    fwd = Math.max(-13, fwd);
    if (nosOn) {
      player.nos = Math.max(0, player.nos - 22 * dt); // usando: drena
      if (player.nos <= 0) { player.nos = 0; player.nosArmed = false; }
    } else {
      // soltou (ou esvaziou): desarma e SEMPRE recarrega — parou de usar antes
      // de acabar? o tanque volta a encher (e precisa atingir 50% p/ rearmar)
      player.nosArmed = false;
      player.nos = Math.min(100, player.nos + 9 * dt);
    }
  } else if (state !== 'count') {
    fwd *= Math.exp(-1.2 * dt);
  }
  if (hb) fwd -= Math.sign(fwd) * 4.5 * dt;

  const target = (lf ? -1 : 0) + (rt ? 1 : 0);
  player.steer += (target - player.steer) * Math.min(1, 9 * dt);
  const spd = Math.abs(fwd);
  const yawGain = 2.6 * spec.yaw * Math.min(1, spd / 9) / (1 + spd * 0.028) * (hb ? 1.55 : 1);
  // h crescente vira à esquerda (forward = (sin h, cos h)) -> D diminui h
  player.h -= player.steer * yawGain * dt * Math.sign(fwd || 1);

  const grip = hb ? 1.15 : spec.grip;
  lat *= Math.exp(-grip * dt);

  const nfX = Math.sin(player.h), nfZ = Math.cos(player.h);
  const nrX = nfZ, nrZ = -nfX;
  player.vx = nfX * fwd + nrX * lat;
  player.vz = nfZ * fwd + nrZ * lat;
  player.x += player.vx * dt;
  player.z += player.vz * dt;

  // colisão com as defensas (limite varia com o nº de faixas local)
  const c = routeClosest(player.x, player.z, player.hint);
  player.hint = c.idx;
  const wallLat = ROUTE.pts[c.idx].wall;
  // contenção: se escapou do corredor (fuga tangente em quina/alça),
  // recoloca na pista apontando na direção certa
  if (Math.sqrt(c.d2) > ROUTE.pts[c.idx].half + 7) {
    player.x = c.qx; player.z = c.qz;
    const spd0 = Math.hypot(player.vx, player.vz) * 0.4;
    player.vx = c.dx * spd0; player.vz = c.dz * spd0;
    player.h = Math.atan2(c.dx, c.dz);
    flash();
  }
  if (Math.abs(c.lat) > wallLat) {
    const over = Math.abs(c.lat) - wallLat;
    const sgn = Math.sign(c.lat);
    player.x -= c.rX * sgn * over;
    player.z -= c.rZ * sgn * over;
    const vLat = player.vx * c.rX + player.vz * c.rZ;
    const impact = vLat * sgn;
    if (impact > 0) {
      const bounce = impact > 6 ? 1.35 : 1.02;
      player.vx -= c.rX * vLat * bounce;
      player.vz -= c.rZ * vLat * bounce;
      if (impact > 6) { flash(); player.vx *= 0.88; player.vz *= 0.88; }
      else if (impact > 2.5) { player.vx *= 0.985; player.vz *= 0.985; }
    }
  }

  // acostamento: espremer-se entre o tráfego e a defensa arrasta o carro
  // (zona além da borda externa das faixas reais)
  const pAt = ROUTE.pts[c.idx];
  const shoulder = Math.abs(c.lat) > (pAt.ln + pAt.onc) * 1.8 - 0.1;
  if (shoulder && state === 'race' && Math.hypot(player.vx, player.vz) > 9) {
    const fr = Math.exp(-1.5 * dt);
    player.vx *= fr; player.vz *= fr;
  }

  // tráfego — hitbox orientada (mais justa: "tirar fino" não conta)
  for (const t of traffic) {
    if (!t.active) continue;
    const dx = player.x - t.mesh.position.x, dz = player.z - t.mesh.position.z;
    if (dx * dx + dz * dz > 40) continue;
    const th = t.mesh.rotation.y;
    const tfx = Math.sin(th), tfz = Math.cos(th);
    const along = dx * tfx + dz * tfz;
    const side = dx * tfz - dz * tfx;
    // moto é estreita: hitbox bem menor
    if (Math.abs(along) > (t.moto ? 2.5 : 3.9) ||
        Math.abs(side) > (t.moto ? 0.95 : 1.6)) continue;

    const d = Math.hypot(dx, dz) || 0.01;
    const nx = dx / d, nz = dz / d;
    const push = Math.max(0, 3.0 - d);
    player.x += nx * push; player.z += nz * push;

    const tvx = (t.wreck ? 0 : tfx * t.v), tvz = (t.wreck ? 0 : tfz * t.v);
    const rel = Math.hypot(player.vx - tvx, player.vz - tvz);

    if (rel > 13 && crashImmunity <= 0) {
      if (!t.wreck) t.wreck = {
        t: 0, y: 0,
        wy: 4.5 + rel * 0.12,
        vx: player.vx * 0.65 + nx * -4, vz: player.vz * 0.65 + nz * -4,
        rx: (Math.random() * 2 - 1) * 6, rz: (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 4),
      };
      stunT = 1.15;
      stunSpin = (Math.random() < 0.5 ? -1 : 1) * (1.6 + Math.random());
      crashImmunity = 2.0;
      player.vx *= 0.30; player.vz *= 0.30;
      flash();
      showMsg('BATIDA!', 1.2);
      crashSound();
      startPursuit(c.s); // bateu? a polícia vem atrás
    } else {
      player.vx = player.vx * 0.985 + nx * 1.2;
      player.vz = player.vz * 0.985 + nz * 1.2;
    }
  }

  // progresso / checkpoints
  if (state === 'race') {
    raceTime += dt;
    if (!noTimer) timeLeft -= dt;
    const cpS = nextCp < cps.length ? cps[nextCp] : finishS;
    if (c.s >= cpS && Math.abs(c.lat) < ROUTE.pts[c.idx].half + 3) {
      if (nextCp < cps.length) {
        activeGates[nextCp].passado = true;
        if (noTimer) {
          showMsg('CHECKPOINT');
        } else {
          const tb = cpGrants[nextCp] || 20;
          timeLeft += tb;
          showMsg('CHECKPOINT  +' + tb + 's');
        }
        nextCp++;
        cpSound();
      } else {
        state = 'win';
        endPursuit(false); // cruzou a chegada: a polícia ficou para trás
        maybeSaveGhost();
        document.getElementById('fim').style.display = 'flex';
        document.getElementById('chegadaTitulo').textContent =
          'CHEGADA: ' + RACE_POINTS[wpEnd].n.toUpperCase();
        document.getElementById('tempofinal').textContent =
          `TEMPO: ${fmtT(raceTime)}  —  ${raceKm()} km  —  ${CARS[carIdx].name}`;
        const lb = loadLB();
        const qualifica = lb.length < 5 || raceTime < lb[lb.length - 1].t;
        renderLBs();
        if (qualifica) {
          const row = document.getElementById('nameRow');
          row.style.display = 'block';
          const inp = document.getElementById('nameInput');
          inp.value = '';
          setTimeout(() => inp.focus(), 100);
        }
      }
    }
    if (!noTimer && timeLeft <= 0) {
      timeLeft = 0;
      state = 'fail';
      endPursuit(false);
      document.getElementById('failTitle').textContent = 'TEMPO ESGOTADO';
      document.getElementById('failSub').textContent = 'O RELÓGIO VENCEU DESSA VEZ';
      document.getElementById('fail').style.display = 'flex';
      document.getElementById('distfail').textContent =
        `VOCÊ PERCORREU ${((c.s - raceS0) / 1000).toFixed(1)} KM DE ${raceKm()} KM`;
    }
  }

  // visual do carro
  car.position.set(player.x, c.y, player.z);
  car.rotation.y = player.h; car.rotation.x = -Math.atan(c.g);
  const ws = car.userData.wheels;
  const roll = fwd * dt / (car.userData.r || 0.34);
  for (let i = 0; i < 4; i++) ws[i].rotation.x += roll;
  ws[0].rotation.y = ws[1].rotation.y = -player.steer * 0.45;
  car.rotation.z = player.steer * Math.min(1, spd / 30) * 0.05;

  updateAudio(fwd, nosOn);
  return { fwd, c, nosOn, shoulder: shoulder && spd > 9 };
}

// ================================================================ câmera
const camPos = new THREE.Vector3(0, 5, -10);
function stepCamera(dt, fwd, nosOn, surfY, shoulder, g = 0) {
  const fX = Math.sin(player.h), fZ = Math.cos(player.h);
  let want;
  if (camMode === 0) {
    const dist = 7.6 + Math.abs(fwd) * 0.032;
    want = new THREE.Vector3(player.x - fX * dist, surfY + 3.1 + Math.abs(fwd) * 0.012 - g * dist, player.z - fZ * dist);
  } else {
    want = new THREE.Vector3(player.x + fX * 0.4, surfY + 1.22, player.z + fZ * 0.4);
  }
  const k = 1 - Math.exp(-(camMode === 0 ? 8 : 18) * dt);
  camPos.lerp(want, k);
  if (camMode === 0) {
    const dx = camPos.x - player.x, dz = camPos.z - player.z;
    const d = Math.hypot(dx, dz), dmax = 7.6 + Math.abs(fwd) * 0.032 + 3.5;
    if (d > dmax) {
      camPos.x = player.x + dx / d * dmax;
      camPos.z = player.z + dz / d * dmax;
    }
  }
  camera.position.copy(camPos);
  if (nosOn) {
    camera.position.x += (Math.random() - 0.5) * 0.12;
    camera.position.y += (Math.random() - 0.5) * 0.12;
  }
  if (stunT > 0) {
    camera.position.x += (Math.random() - 0.5) * 0.5;
    camera.position.y += (Math.random() - 0.5) * 0.5;
  }
  if (shoulder) { // zebra/acostamento: trepidação
    camera.position.x += (Math.random() - 0.5) * 0.14;
    camera.position.y += (Math.random() - 0.5) * 0.14;
  }
  camera.lookAt(player.x + fX * 11, surfY + 1.0 + g * 11, player.z + fZ * 11);
  const wantFov = 62 + Math.abs(fwd) / spec.vmax * 14 + (nosOn ? 9 : 0);
  camera.fov += (wantFov - camera.fov) * Math.min(1, 6 * dt);
  camera.updateProjectionMatrix();
}

// ================================================================ loop
let lastT = performance.now();
const elCarga = document.getElementById('carga');
let mundoPronto = false, cargaMax = 1, cargaT = 0; // cenário ao redor da largada já montado?

// boot: corredor padrão + carro na largada
{
  selectRoute(resolveRace(wpStart, wpEnd).R);
  const c = routeSample(40);
  player.x = c.x; player.z = c.z;
  player.h = Math.atan2(c.dx, c.dz);
  player.hint = c.idx;
  car.position.set(c.x, c.y, c.z);
  car.rotation.y = player.h;
  camPos.set(c.x - Math.sin(player.h) * 9, c.y + 4, c.z - Math.cos(player.h) * 9);
  renderMenu();
  renderLBs();
  const nTerm = [...new Set(ROUTES.flatMap(R => [R.from, R.to]))].length;
  document.getElementById('subtitulo').innerHTML =
    `${nTerm} TERMINAIS REAIS &nbsp;&bull;&nbsp; DE MURIQUI AO FUND&Atilde;O &nbsp;&bull;&nbsp; ESCOLHA SEU TRAJETO`;
}

function frame() {
  requestAnimationFrame(frame);
  const now = performance.now();
  let dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;

  if (paused && state === 'race') { // congela física/relógio; só renderiza
    look.render(0, 0);
    return;
  }

  if (!mundoPronto && env.ready(player.x, player.z, cargaT && now - cargaT > 12000) && !COR.pending && COR.ready(routeClosest(player.x, player.z, player.hint).s)) {
    mundoPronto = true; elCarga.classList.add('ok');
    document.getElementById('goIntro').textContent = 'PRESSIONE ENTER';
  }
  if (state === 'count' && !mundoPronto) { // espera o cenário da largada montar
    showMsg('CARREGANDO CENÁRIO…', 0.3);
  } else if (state === 'count') {
    countT -= dt;
    const n = Math.ceil(countT - 0.5);
    if (countT <= 0.5) { state = 'race'; showMsg('GO!', 0.9); }
    else showMsg(String(n), 0.4);
  }

  const r = stepPlayer(dt);
  stepTraffic(dt, r.c.s);
  stepPolice(dt, r.c.s, r.c.lat, Math.hypot(player.vx, player.vz));
  stepCamera(dt, r.fwd, r.nosOn, r.c.y, r.shoulder, r.c.g);
  updateLocal(dt, r.c.s);
  // grava e reproduz a sombra do melhor tempo
  if (state === 'race') {
    ghostRecT += dt;
    if (ghostRecT > 0.4) {
      ghostRecT = 0;
      ghostRec.push([+raceTime.toFixed(2), Math.round(r.c.s), +r.c.lat.toFixed(1)]);
    }
    stepGhost();
  }

  elVel.textContent = Math.round(Math.abs(r.fwd) * 3.6);
  elNos.style.width = player.nos + '%';
  // cor da barra: em uso=azul, pronto p/ armar (>=50%)=verde, carregando=cinza
  elNos.style.background = player.nosArmed
    ? 'linear-gradient(90deg,#2da8ff,#9fe2ff)'
    : (player.nos >= NOS_ARM ? 'linear-gradient(90deg,#3ad17a,#9fffba)'
                             : 'linear-gradient(90deg,#7a7a7a,#a9a9a9)');
  if (state === 'race' || state === 'count') {
    if (noTimer) {
      elTempo.textContent = fmtT(raceTime);
      elTempo.className = '';
    } else {
      elTempo.textContent = timeLeft.toFixed(1);
      elTempo.className = timeLeft < 10 ? 'pouco' : '';
    }
    const cpS = nextCp < cps.length ? cps[nextCp] : finishS;
    const dist = Math.max(0, cpS - r.c.s);
    elCp.textContent = (nextCp < cps.length
      ? `CHECKPOINT ${nextCp + 1}/${cps.length}`
      : 'CHEGADA: ' + RACE_POINTS[wpEnd].n.toUpperCase()) + ` · ${Math.round(dist)} m`;
  }
  if (msgT > 0) { msgT -= dt; if (msgT <= 0) elMsg.style.opacity = 0; }

  if (DEBUG) updateDebug(r);

  // portais: só os próximos entram na cena
  if (corridor && state !== 'intro') for (const g of activeGates) g.grp.visible = g.s > r.c.s - 200 && g.s < r.c.s + 3600;
  drawMinimap();
  car.visible = camMode === 0 || state === 'intro';
  const carregando = !mundoPronto;
  if (carregando) { // tela cobre a montagem do cenário
    elCarga.classList.remove('ok'); cargaMax = Math.max(cargaMax, env.falta);
    elCarga.firstElementChild.style.width = Math.round(100 * (1 - env.falta / cargaMax)) + '%';
    cargaT = cargaT || now; // relógio real: depois de 12 s larga mesmo se faltar algum bloco distante
  } else { cargaMax = 1; cargaT = 0; }
  env.update(player.x, player.z, player.h, dt, carregando ? 90 : 0);
  COR.update(r.c.s, carregando ? 60 : 3, false);
  setCarEnvIntensity(look.lights(player.x, r.c.y, player.z, player.h, r.c.tun ? env.tunIn(r.c.s) : 0, dt) * .88 + .12);
  look.render(dt, Math.min(1, Math.max(0, (Math.abs(r.fwd) - 28) / 60) + (r.nosOn ? .45 : 0)));
  if (!carregando && !document.hidden) look.adapt();
}
// ---- HUD de DEBUG da perseguição (F2 / B alterna) ----
const elDbg = document.getElementById('dbg');
function updateDebug(r) {
  if (elDbg.style.display !== 'block') elDbg.style.display = 'block';
  const kmh = (Math.hypot(player.vx, player.vz) * 3.6) | 0;
  const nosOn = (keys.ShiftLeft || keys.ShiftRight) && player.nos > 0;
  let s = `build ${GAME_VERSION}  ${DIFF_LEVELS[diffIdx].n}  ${CARS[carIdx].name}\n`;
  s += `vel ${kmh} km/h   nitro ${player.nos.toFixed(0)}%${nosOn ? ' [ON]' : ''}\n`;
  if (pursuit) {
    const gap = pursuit.nearGap === undefined ? 0 : pursuit.nearGap;
    const pcKmh = ((pursuit.pcSpd || 0) * 3.6) | 0;
    const ate = Math.max(0, ESCAPE_DIST - gap);
    const escPct = ((pursuit.escapeT / ESCAPE_HOLD) * 100) | 0;
    const catchPct = ((pursuit.catchT / CATCH_HOLD) * 100) | 0;
    s += `--- PERSEGUICAO (${pursuit.n} viaturas) ---\n`;
    s += pursuit.grace > 0 ? `GRACE ${pursuit.grace.toFixed(1)}s (recuperando, nada conta)\n`
                           : `gap ${gap.toFixed(0)}m   viatura ${pcKmh} km/h\n`;
    s += `FUGA: precisa gap > ${ESCAPE_DIST}m por ${ESCAPE_HOLD}s\n`;
    s += `  falta abrir: ${ate.toFixed(0)}m   contador fuga: ${escPct}%\n`;
    s += `PRISAO: gap < ${CATCH_DIST}m por ${CATCH_HOLD}s   contador: ${catchPct}%`;
  } else {
    s += `--- sem perseguicao (bata em um carro p/ iniciar) ---`;
  }
  elDbg.textContent = s;
}

frame();

// exposição para depuração/testes automatizados
window.__DBG = { env, COR, look, get pronto() { return mundoPronto; }, set paused(v) { paused = v; }, player, keys, routeClosest, routeSample, scene, camera, THREE, traffic,
  ROUTES, RACE_POINTS, resolveRace, startPursuit, policeCars,
  get pursuit() { return pursuit; },
  get spec() { return spec; },
  get diffIdx() { return diffIdx; },
  get cpGrants() { return cpGrants; },
  get noTimer() { return noTimer; },
  get ROUTE() { return ROUTE; },
  get state() { return state; }, get timeLeft() { return timeLeft; },
  get nextCp() { return nextCp; } };

addEventListener('resize', () => {
  look.resize();
});
