// Modelos de carro procedurais: carroceria por "loft" (seções curvas ao longo do
// comprimento), estufa de vidro, rodas com aro, faróis, lanternas, placa Mercosul.
// Tudo de um carro vira UMA malha (cor + rugosidade/metal por vértice) + rodas.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

let ENV = null; const mats = [];
export function setCarEnv(tex) { ENV = tex; for (const m of mats) { m.envMap = tex; m.needsUpdate = true; } }
export function setCarEnvIntensity(k) { for (const m of mats) m.envMapIntensity = k * m.userData.k; }

function bodyMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMap: ENV });
  m.userData.k = 1.15;
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aRM; varying vec3 vRM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRM;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * vRM.z;');
  };
  m.customProgramCacheKey = () => 'rmwcar'; mats.push(m); return m;
}
let MAT = null; const mat = () => MAT || (MAT = bodyMaterial());

// ------------------------------------------------------------ acumulador
const C = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const PAINT = [.26, .35, 0], PLASTIC = [.75, 0, 0], GLASS = [.06, .55, 0], CHROME = [.18, 1, 0], RUBBER = [.95, 0, 0], LAMP = [.08, .3, .22], TAIL = [.12, .1, .30];
class Acc {
  constructor() { this.p = []; this.n = []; this.c = []; this.r = []; }
  geo(g, col, rm, m) {
    if (m) g.applyMatrix4(m);
    if (g.index) g = g.toNonIndexed();
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i++) { this.p.push(p[i]); this.n.push(n[i]); }
    for (let i = 0; i < p.length / 3; i++) { this.c.push(col[0], col[1], col[2]); this.r.push(rm[0], rm[1], rm[2]); }
  }
  box(x, y, z, w, h, d, col, rm, rx = 0, ry = 0) {
    const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); g.translate(x, y, z); this.geo(g, col, rm);
  }
  // superfície: grade [i][j] de pontos -> normais suaves
  grid(G, col, rm, flip) {
    const a = G.length, b = G[0].length, pos = [], idx = [];
    for (const r of G) for (const q of r) pos.push(q[0], q[1], q[2]);
    for (let i = 0; i < a - 1; i++) for (let j = 0; j < b - 1; j++) {
      const k = i * b + j; const t = [k, k + 1, k + b, k + 1, k + b + 1, k + b];
      if (flip) t.reverse(); idx.push(...t);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); this.geo(g, col, rm);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('aRM', new THREE.Float32BufferAttribute(this.r, 3)); g.computeBoundingSphere(); return g;
  }
}
// interpolação suave de uma linha [[z, v], ...] (z crescente)
function curve(L) {
  return z => {
    if (z <= L[0][0]) return L[0][1]; const e = L[L.length - 1]; if (z >= e[0]) return e[1];
    let i = 0; while (L[i + 1][0] < z) i++;
    const t = (z - L[i][0]) / (L[i + 1][0] - L[i][0]), s = t * t * (3 - 2 * t); return L[i][1] + (L[i + 1][1] - L[i][1]) * (s * .6 + t * .4);
  };
}

// ------------------------------------------------------------ formas
// z normalizado -0,5 (traseira) .. 0,5 (frente); alturas em metros
// top: linha capô/ombro/porta-malas · gh: [base parabrisa, teto frente, teto trás, base vigia, altura teto, afunilamento]
const S = {
  uno:   { top: [[-.5,.80],[-.47,.92],[-.3,.94],[.2,.92],[.27,.90],[.44,.80],[.485,.70],[.5,.55]], gh: [.255,.10,-.42,-.485,1.43,.86], r: .29, wb: [.335,-.315], sq: 1 },
  kwid:  { top: [[-.5,.80],[-.46,.98],[-.2,1.0],[.2,.98],[.28,.96],[.44,.88],[.485,.76],[.5,.58]], gh: [.27,.09,-.36,-.475,1.50,.84], r: .315, wb: [.335,-.32], clad: 1, lift: .06, rack: 1 },
  wrv:   { top: [[-.5,.84],[-.46,1.02],[-.2,1.02],[.2,1.0],[.27,.98],[.43,.90],[.485,.78],[.5,.60]], gh: [.27,.08,-.35,-.47,1.58,.84], r: .335, wb: [.33,-.32], clad: 1, lift: .06, rack: 1 },
  gol:   { top: [[-.5,.72],[-.47,.88],[-.3,.90],[.15,.88],[.23,.86],[.44,.74],[.488,.64],[.5,.5]], gh: [.225,.07,-.33,-.475,1.36,.84], r: .30, wb: [.33,-.31], sq: 1, lip: 1 },
  hrv:   { top: [[-.5,.86],[-.46,1.04],[-.2,1.04],[.2,1.0],[.26,.98],[.42,.92],[.485,.78],[.5,.60]], gh: [.255,.06,-.29,-.47,1.57,.82], r: .35, wb: [.325,-.31], clad: 1, lift: .05 },
  opala: { top: [[-.5,.66],[-.48,.80],[-.3,.86],[.0,.84],[.14,.85],[.42,.82],[.48,.74],[.5,.56]], gh: [.135,.0,-.16,-.305,1.33,.80], r: .33, wb: [.31,-.29], sq: 1, chrome: 1, stripeH: 1 },
  civic: { top: [[-.5,.70],[-.47,.90],[-.36,.95],[-.1,.90],[.18,.87],[.25,.85],[.42,.74],[.485,.62],[.5,.48]], gh: [.255,.04,-.17,-.37,1.40,.80], r: .33, wb: [.325,-.30], wing: 1 },
  m3:    { top: [[-.5,.66],[-.475,.86],[-.34,.90],[-.1,.86],[.12,.85],[.2,.84],[.43,.74],[.485,.62],[.5,.46]], gh: [.19,.03,-.17,-.33,1.33,.80], r: .345, wb: [.32,-.29], flare: 1, gt: 1, wide: 1.02, kidney: 1 },
  p911:  { top: [[-.5,.60],[-.46,.74],[-.34,.86],[-.1,.86],[.1,.82],[.2,.78],[.38,.70],[.47,.60],[.5,.44]], gh: [.22,.04,-.10,-.42,1.27,.76], r: .345, wb: [.31,-.27], flare: 1.6, duck: 1, round: 1 },
  sedan: { top: [[-.5,.68],[-.47,.92],[-.34,.96],[-.1,.92],[.18,.89],[.25,.87],[.43,.77],[.487,.64],[.5,.5]], gh: [.25,.05,-.17,-.36,1.44,.80], r: .32, wb: [.33,-.31] },
  hatch: { top: [[-.5,.78],[-.46,.96],[-.2,.96],[.2,.92],[.27,.90],[.44,.79],[.487,.67],[.5,.5]], gh: [.27,.08,-.33,-.475,1.46,.82], r: .31, wb: [.34,-.32] },
  suv:   { top: [[-.5,.86],[-.46,1.06],[-.2,1.05],[.2,1.02],[.27,1.0],[.43,.93],[.485,.80],[.5,.6]], gh: [.265,.08,-.36,-.47,1.63,.84], r: .35, wb: [.33,-.31], clad: 1, lift: .06, rack: 1 },
  pickup:{ top: [[-.5,.98],[-.48,1.04],[-.12,1.04],[.0,1.04],[.22,1.03],[.28,1.01],[.44,.95],[.487,.82],[.5,.6]], gh: [.265,.11,-.06,-.12,1.70,.86], r: .36, wb: [.33,-.31], bed: 1, lift: .1, clad: 1 },
  van:   { top: [[-.5,.80],[-.485,1.0],[-.2,1.0],[.25,1.0],[.36,1.0],[.45,.88],[.49,.70],[.5,.55]], gh: [.40,.22,-.47,-.495,1.84,.93], r: .31, wb: [.35,-.32], cargo: 1 },
};

const plateTex = {};
function shape(kind, L, W, color, opt = {}) {
  const s = S[kind], A = new Acc(), col = C(color), hw = W / 2, dark = C(0x0c0d0f), trim = C(0x1a1b1d), lift = s.lift || 0;
  const top = curve(s.top), r = s.r, zf = s.wb[0] * L, zr = s.wb[1] * L;
  const plan = z => { // largura em planta: afunila nas pontas
    const e = Math.max(0, Math.abs(z) - (s.round ? .30 : .38)) / (.5 - (s.round ? .30 : .38)); let w = hw * (1 - (s.sq ? .07 : .16) * e * e);
    if (s.flare) for (const q of s.wb) w += .035 * s.flare * Math.exp(-Math.pow((z - q) / .075, 2)); return w;
  };
  const bot = z => .20 + lift + .10 * Math.pow(Math.max(0, Math.abs(z) - .40) / .10, 2);
  // ---- casco inferior
  const N = 34, zs = []; for (let i = 0; i <= N; i++) { const t = i / N; zs.push(-.5 + t); } zs[0] = -.4995; zs[N] = .4995;
  zs.splice(1, 0, -.49); zs.splice(zs.length - 1, 0, .49);
  const sec = (z, sg) => {
    const w = plan(z), y0 = bot(z), y1 = Math.max(y0 + .1, top(z)), h = y1 - y0, q = .5 + .5 * Math.min(1, (.5 - Math.abs(z)) / .03);
    return [[0, y0], [w * .86, y0], [w * .97, y0 + .07 * h], [w, y0 + .26 * h], [w * 1.004, y0 + .52 * h], [w * .985, y0 + .74 * h], [w * .955, y0 + .88 * h], [w * .88, y1 - .025], [w * .72, y1 - .002], [w * .4, y1 + .012], [0, y1 + .016]]
      .map(([x, y]) => [sg * x * (x === 0 ? 1 : q), y, z * L]);
  };
  for (const sg of [1, -1]) A.grid(zs.map(z => sec(z, sg)), col, PAINT, sg < 0);
  // tampas dianteira/traseira
  for (const [z, f] of [[zs[0], true], [zs[zs.length - 1], false]]) for (const sg of [1, -1]) {
    const a = sec(z, sg), c = a.map(q => [0, q[1], q[2]]); A.grid([a, c], col, PAINT, (sg < 0) !== f);
  }
  // saia/plásticos
  if (s.clad) for (const sg of [1, -1]) A.box(sg * (hw - .015), .27 + lift, 0, .06, .16, L * .5, trim, PLASTIC);
  A.box(0, .22 + lift, L * .487, W * .82, .14, .08, trim, PLASTIC); A.box(0, .27 + lift, -L * .49, W * .84, .16, .07, trim, PLASTIC);
  // ---- caixas de roda + rodas
  for (const z of [zf, zr]) for (const sg of [1, -1]) {
    const pw = plan(z / L), g = new THREE.CircleGeometry(r + .075, 22, -.12, Math.PI + .24); g.rotateY(sg * Math.PI / 2); g.translate(sg * (pw + .008), r, z); A.geo(g, dark, RUBBER);
  }
  // ---- estufa (vidros + teto + colunas)
  const [z0, z1, z2, z3, yR, tp] = s.gh; const gz = [], M = 7;
  const yb = z => top(z) - .012;
  const ring = (z, up) => { // meia seção da estufa em z: do ombro até o teto
    let k; if (z > z1) k = (z0 - z) / (z0 - z1); else if (z < z2) k = (z - z3) / (z2 - z3); else k = 1; k = Math.max(0, Math.min(1, k));
    const kk = Math.pow(k, .9), b = yb(z), ty = b + (yR + .025 * Math.sin(Math.PI * Math.min(1, Math.max(0, (z - z2) / (z1 - z2)))) - b) * kk + up, wb = plan(z) * .90, wt = plan(z) * tp * .92, o = [];
    const wT = wb + (wt - wb) * kk;
    o.push([wb, b]); o.push([wb + (wT - wb) * .55, b + (ty - b) * .55]); o.push([wT * 1.0, b + (ty - b) * .90]); o.push([wT * .93, b + (ty - b) * .975]); o.push([wT * .6, ty]); o.push([0, ty + .008]); return o.map(q => [q[0], q[1], z * L]);
  };
  for (let i = 0; i <= 5; i++) gz.push(z3 + (z2 - z3) * i / 5); for (let i = 1; i <= 6; i++) gz.push(z2 + (z1 - z2) * i / 6); for (let i = 1; i <= 5; i++) gz.push(z1 + (z0 - z1) * i / 5);
  const glass = C(opt.cargo ? 0xe8e8e6 : 0x0b1014);
  for (const sg of [1, -1]) {
    const m = q => [q[0] * sg, q[1], q[2]];
    A.grid(gz.map(z => ring(z, 0).map(m)), glass, GLASS, sg < 0);
    // teto pintado
    const roofZ = []; for (let i = 0; i <= 8; i++) roofZ.push(z2 - .02 + (z1 - z2 + .035) * i / 8);
    A.grid(roofZ.map(z => ring(z, .012).slice(2).map((q, k) => [q[0] * sg * (k < 2 ? 1.012 : 1), q[1], q[2]])), opt.roof ? C(opt.roof) : col, PAINT, sg < 0);
    // colunas A, B, C
    const pil = (za, zb, w) => { const e = .012; const P = t => ring(za + (zb - za) * t, 0); const Gd = []; for (let i = 0; i <= 5; i++) { const t = i / 5, a = P(t), zz = za + (zb - za) * t; const row = a.slice(0, 3); const y = [0, .5, 1][Math.min(2, i)]; void y; Gd.push(row); } void w; void e; return Gd; }; void pil;
    const strip = (zA, zB, w) => { // coluna do ombro (zA) ao teto (zB)
      const Gd = []; for (let i = 0; i <= 4; i++) { const t = i / 4, z = zA + (zB - zA) * t, row = []; for (const dz of [-w / 2, w / 2]) { const q = ring(z + dz / L, 0); const n = t * 2; const a = q[Math.min(2, Math.floor(n))], b = q[Math.min(2, Math.floor(n) + 1)], f = n - Math.floor(n); row.push([sg * ((a[0] + (b[0] - a[0]) * f) + .012), a[1] + (b[1] - a[1]) * f, (z + dz / L) * L]); } Gd.push(row); }
      A.grid(Gd, col, PAINT, sg > 0);
    };
    const mid = (z1 + z2) / 2 + .02; strip(mid, mid, .075);
    if (!opt.cargo) { strip(z2 + .01, z2, .13); }
    if (s.cargo) { const Gd = []; for (let i = 0; i <= 4; i++) { const z = z2 + (mid - z2) * i / 4; Gd.push(ring(z, 0).slice(0, 3).map(q => [sg * (q[0] + .014), q[1], q[2]])); } A.grid(Gd, col, PAINT, sg < 0); }
    // retrovisor
    A.box(sg * (hw * .93 + .09), yb(z0 - .05) + .10, (z0 - .055) * L, .19, .12, .09, opt.mirror ? C(opt.mirror) : col, PAINT);
    // maçanetas e vinco lateral
    A.box(sg * (hw * .985), top(0) - .13, (mid - .05) * L, .025, .025, .15, s.chrome ? C(0xcfd2d6) : trim, s.chrome ? CHROME : PLASTIC);
    A.box(sg * (hw * .985), top(.1) - .13, (mid + .14) * L, .025, .025, .15, s.chrome ? C(0xcfd2d6) : trim, s.chrome ? CHROME : PLASTIC);
    if (s.rack) A.box(sg * hw * tp * .80, yR + .045, (z1 + z2) / 2 * L, .035, .035, (z1 - z2) * L * .86, C(0x8d9095), CHROME);
  }
  if (s.bed) { A.box(0, 1.045, (-.5 + z3) / 2 * L, W * .78, .02, (z3 + .47) * L, dark, RUBBER); }
  // ---- dianteira
  const yh = top(.47), fz = L * .487, wF = plan(.47);
  const lampY = Math.min(yh - .10, .74 + lift), LW = s.sq ? .34 : .40;
  for (const sg of [1, -1]) {
    A.box(sg * (wF - LW / 2 - .05), lampY, fz - .035, LW, s.sq ? .15 : .12, .10, C(0x9fb0c0), LAMP, 0, sg * (s.sq ? 0 : .22)); A.box(sg * (wF - LW / 2 - .05), lampY, fz + (s.sq ? .018 : .012), .12, .07, .02, C(0xfff4dc), [.2, 0, .8]);
    if (kind === 'p911') { const g = new THREE.SphereGeometry(.13, 16, 12); g.scale(1, 1, 1.5); g.translate(sg * (wF - .19), .60, L * .425); A.geo(g, C(0xdfe6ee), LAMP); }
    A.box(sg * (wF * .66), .36 + lift, fz + .012, .16, .09, .05, C(0xbfc6cc), LAMP);           // milha
    // lanternas
    const wR = plan(-.47), ty = Math.min(top(-.47) - .10, .86 + lift);
    if (s.gt || kind === 'opala') A.box(sg * (wR - .25), ty - .02, -L * .488, .42, .13, .06, C(0xd01408), TAIL);
    else if (kind === 'p911') A.box(sg * (wR - .27), ty - .02, -L * .478, .44, .085, .09, C(0xd01408), TAIL, 0, sg * .18);
    else if (s.gh[3] < -.45) A.box(sg * (wR - .10), ty + .05, -L * .488, .15, .30, .06, C(0xd01408), TAIL);
    else A.box(sg * (wR - .21), ty, -L * .485, .36, .13, .07, C(0xd01408), TAIL, 0, sg * .12);
    { const v = s.gh[3] < -.45 && kind !== 'p911' && !s.gt && kind !== 'opala', cx = v ? wR - .10 : kind === 'p911' ? wR - .27 : (s.gt || kind === 'opala') ? wR - .25 : wR - .21, cy = v ? ty + .05 : ty - (s.gt || kind === 'opala' || kind === 'p911' ? .02 : 0);
      const n = v ? 1 : 2; for (let i = 0; i < n; i++) A.box(sg * (cx + (n > 1 ? (i - .5) * .17 : 0)), cy + (v ? .05 : 0), -L * .488 - .045, v ? .07 : .10, v ? .13 : .06, .03, C(0xff3a20), [.2, 0, .9], 0, 0); }
    A.box(sg * (wR - .16), ty - .13, -L * .491, .16, .035, .04, C(0xe8e0d0), LAMP);
  }
  if (s.kidney) for (const sg of [1, -1]) { A.box(sg * .15, yh - .115, fz, .25, .13, .05, dark, PLASTIC); A.box(sg * .15, yh - .115, fz - .006, .285, .165, .05, C(0xc8ccd0), CHROME); }
  else if (kind !== 'p911') { A.box(0, lampY, fz + .002, W * .40, .12, .05, dark, PLASTIC); A.box(0, lampY, fz + .012, W * .40, .018, .05, C(s.chrome ? 0xd8dade : 0x9a9ea4), CHROME); }
  A.box(0, .36 + lift, fz + .010, W * .46, .13, .05, dark, PLASTIC);
  if (s.chrome) for (const z of [L * .497, -L * .497]) A.box(0, .46, z, W * .93, .10, .09, C(0xd4d8dc), CHROME);
  // vigia/porta-malas: friso, escapamentos
  A.box(0, top(-.47) - .02, -L * .492, W * .5, .02, .03, trim, PLASTIC);
  for (const sg of (s.gt || kind === 'p911' || s.wing) ? [1, -1] : [1]) { const g = new THREE.CylinderGeometry(.042, .042, .14, 10); g.rotateX(Math.PI / 2); g.translate(sg * W * .28, .24 + lift, -L * .5); A.geo(g, C(0xaab0b6), CHROME); }
  // ---- aerofólios
  const wing = (y, z, ch) => { A.box(0, y, z, W * .9, .035, ch, opt.wingCol ? C(opt.wingCol) : trim, PLASTIC, -.10); for (const sg of [1, -1]) { A.box(sg * W * .45, y, z, .02, .13, ch + .06, trim, PLASTIC); A.box(sg * W * .28, (y + top(z / L)) / 2, z + .02, .035, y - top(z / L), .13, trim, PLASTIC); } };
  if (s.gt) { wing(1.18, -L * .435, .32); A.box(0, .20, fz + .05, W * .92, .03, .22, trim, PLASTIC); }
  if (s.wing) wing(1.12, -L * .44, .24);
  if (s.duck) { A.box(0, .93, -L * .425, W * .74, .04, .34, col, PAINT, -.22); A.box(0, .86, -L * .41, W * .6, .05, .26, trim, PLASTIC); }
  if (s.lip) A.box(0, yR - .04, (z2 - .035) * L, W * .66, .04, .2, trim, PLASTIC, -.15);
  // ---- faixas (M3 GTR azul/prata; Opala SS preta)
  if (opt.stripes) {
    for (const [x0, x1, cc] of opt.stripes) {
      const cs = C(cc), body = z => top(z) + .021 - .006 * Math.min(1, (x0 * x0) / .2); const seg = (a, b, f) => { const Gd = []; for (let i = 0; i <= 16; i++) { const z = a + (b - a) * i / 16; Gd.push([[x0, f(z), z * L], [x1, f(z), z * L]]); } A.grid(Gd, cs, PAINT, true); };
      seg(z0 - .005, .478, body); seg(-.478, z3 + .005, body); seg(z2 - .02, z1 + .015, z => ring(z, .012)[5][1] + .006);
    }
  }
  if (opt.side) for (const sg of [1, -1]) { const Gd = []; for (let i = 0; i <= 18; i++) { const z = (zr + r + .09) / L + (zf - zr - 2 * r - .18) / L * i / 18, w = plan(z) * 1.006 + .006, y0 = bot(z), h = top(z) - y0; Gd.push([[sg * w, y0 + h * opt.side[1], z * L], [sg * w, y0 + h * opt.side[2], z * L]]); } A.grid(Gd, C(opt.side[0]), PAINT, sg < 0); }
  // ---- placa Mercosul (faixa azul + fundo branco)
  for (const [z, f] of [[-L * .5 - .012, -1], [L * .5 + .02, 1]]) { const y = f < 0 ? Math.max(.5, top(-.48) - .28) : .40 + lift; A.box(0, y, z, .42, .13, .012, C(0xf0f0ec), PLASTIC); A.box(0, y + .052, z + f * .002, .42, .03, .012, C(0x1b3f94), PLASTIC); A.box(0, y - .015, z + f * .003, .30, .055, .010, C(0x2a2c30), PLASTIC); }
  return { A, s, zf, zr, r, plan, L, top };
}

// ------------------------------------------------------------ roda
const wheelCache = {};
function wheelGeo(r, w, style) {
  const k = r + '|' + w + '|' + style; if (wheelCache[k]) return wheelCache[k];
  const A = new Acc(), ty = new THREE.TorusGeometry(r - .055, .058, 8, 22); ty.scale(1, 1, w / .115); ty.rotateY(Math.PI / 2); A.geo(ty, C(0x141415), RUBBER);
  const rim = C(style === 'steel' ? 0x9b9ea2 : style === 'gold' ? 0xb08d3a : style === 'dark' ? 0x3b3e43 : 0xc3c7cc), R = r - .085;
  for (const sg of [1, -1]) { const d = new THREE.CircleGeometry(R, 22); d.rotateY(sg * Math.PI / 2); d.translate(sg * w * .18, 0, 0); A.geo(d, C(0x1c1d1f), PLASTIC);
    const ri = new THREE.TorusGeometry(R, .014, 6, 22); ri.rotateY(Math.PI / 2); ri.translate(sg * w * .42, 0, 0); A.geo(ri, rim, CHROME);
    const n = style === 'steel' ? 8 : style === 'gold' ? 10 : 5;
    for (let i = 0; i < n; i++) { const g = new THREE.BoxGeometry(.03, R, n > 6 ? .035 : .075); g.translate(0, R / 2, 0); g.rotateX(i / n * Math.PI * 2); g.translate(sg * w * .36, 0, 0); A.geo(g, rim, CHROME); }
    const hb = new THREE.CylinderGeometry(.05, .05, .03, 10); hb.rotateZ(Math.PI / 2); hb.translate(sg * w * .42, 0, 0); A.geo(hb, rim, CHROME); }
  return (wheelCache[k] = A.build());
}

// ------------------------------------------------------------ API
const KIND = { 'Fiat Uno Mille': 'uno', 'Renault Kwid': 'kwid', 'Honda WR-V': 'wrv', 'VW Gol GTI': 'gol', 'Honda HR-V': 'hrv', 'Chevrolet Opala SS': 'opala', 'Honda Civic Si': 'civic', 'BMW M3 GTR': 'm3', 'Porsche 911 Turbo': 'p911' };
const OPT = {
  m3: { stripes: [[-.60, -.12, 0x1f49b8], [.12, .60, 0x1f49b8]], side: [0x1f49b8, .18, .62], rim: 'dark', wingCol: 0xd8dde4 },
  opala: { stripes: [[-.52, -.24, 0xd8d8d4], [.24, .52, 0xd8d8d4]], rim: 'steel' }, gol: { side: [0x111214, .02, .30] }, uno: { rim: 'steel', mirror: 0x1a1b1d }, civic: { rim: 'dark' }, p911: {},
};
export function makePlayerCar(spec) {
  const kind = KIND[spec.name] || 'sedan', o = OPT[kind] || {}, W = spec.body[0], L = spec.body[2];
  const b = shape(kind, L, W, spec.color, o), g = new THREE.Group(), m = new THREE.Mesh(b.A.build(), mat()); m.castShadow = true; m.receiveShadow = true; g.add(m);
  const wheels = [], ww = kind === 'm3' || kind === 'p911' ? .27 : .21, wg = wheelGeo(b.r, ww, o.rim || 'alloy');
  for (const [sx, z] of [[-1, b.zf], [1, b.zf], [-1, b.zr], [1, b.zr]]) { const w = new THREE.Mesh(wg, mat()); w.rotation.order = 'YXZ'; w.position.set(sx * (b.plan(z / L) - ww * .42), b.r, z); w.castShadow = true; g.add(w); wheels.push(w); }
  g.userData.wheels = wheels; g.userData.r = b.r; g.userData.L = L; g.userData.W = W;
  g.userData.tail = { x: b.plan(-.47) - .22, y: Math.min(b.top(-.47) - .1, .86), z: -L * .5 };
  g.add(blob(W, L)); return g;
}
// sombra de contato (oclusão sob o carro)
let blobTex = null, blobMat = null;
function blob(W, L) {
  if (!blobTex) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 128; const x = c.getContext('2d'); x.filter = 'blur(7px)'; x.fillStyle = '#000'; x.fillRect(13, 13, 38, 102);
    blobTex = new THREE.CanvasTexture(c); blobMat = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, opacity: .8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.6, L * 1.22), blobMat); m.rotation.x = -Math.PI / 2; m.position.y = .05; m.renderOrder = 1; m.userData.blob = true; return m;
}
const trafCache = {};
const TK = ['hatch', 'sedan', 'suv', 'hatch', 'pickup', 'sedan', 'hatch', 'van', 'suv', 'gol'];
const DIM = { hatch: [1.7, 3.95], sedan: [1.72, 4.35], suv: [1.8, 4.3], pickup: [1.8, 4.5], van: [1.72, 4.2], gol: [1.65, 3.9] };
// cores reais de rua: branco/prata/preto/cinza dominam; táxi carioca amarelo com faixa azul
const TCOL = [0xe9e9e6, 0xb4b8bd, 0x16181b, 0x6d7278, 0xe9e9e6, 0x8f1d1d, 0xb4b8bd, 0x1f3560, 0x16181b, 0x5b2230, 0xe9e9e6, 0x4e5a48];
export function makeTrafficCar(i) {
  const taxi = i % 9 === 4, kind = taxi ? 'sedan' : TK[i % TK.length], col = taxi ? 0xf2b705 : TCOL[(i * 7 + (i >> 3)) % TCOL.length], k = kind + col;
  if (!trafCache[k]) {
    const [W, L] = DIM[kind], b = shape(kind, L, W, col, taxi ? { side: [0x14357c, .50, .72] } : {});
    for (const [sx, z] of [[-1, b.zf], [1, b.zf], [-1, b.zr], [1, b.zr]]) { const m = new THREE.Matrix4().makeTranslation(sx * (b.plan(z / L) - .085), b.r, z), g = wheelGeo(b.r, .2, (i & 1) ? 'steel' : 'alloy'); const p = g.clone(); p.applyMatrix4(m); const a = b.A; for (const [n, d] of [['position', a.p], ['normal', a.n], ['color', a.c], ['aRM', a.r]]) { const arr = p.attributes[n].array; for (let q = 0; q < arr.length; q++) d.push(arr[q]); } }
    if (taxi) { b.A.box(0, 1.50, .0, .5, .12, .16, C(0xf4f4ef), PLASTIC); }
    trafCache[k] = { g: b.A.build(), W, L };
  }
  const t = trafCache[k], g = new THREE.Group(), m = new THREE.Mesh(t.g, mat()); m.castShadow = true; g.add(m); g.add(blob(t.W, t.L)); return g;
}
export function makeMoto(i) {
  const A = new Acc(), col = C([0xb01818, 0x16181b, 0x1f49b8, 0xe9e9e6][i % 4]), dk = C(0x151617), sk = C(0x2a2f3a);
  for (const z of [.68, -.62]) { const g = wheelGeo(.31, .11, 'dark').clone(); const m = new THREE.Matrix4().makeTranslation(0, .31, z); g.applyMatrix4(m); for (const [n, d] of [['position', A.p], ['normal', A.n], ['color', A.c], ['aRM', A.r]]) { const arr = g.attributes[n].array; for (let q = 0; q < arr.length; q++) d.push(arr[q]); } }
  const ell = (x, y, z, a, b, c, co, rm, rx = 0) => { const g = new THREE.SphereGeometry(1, 12, 9); g.scale(a, b, c); if (rx) g.rotateX(rx); g.translate(x, y, z); A.geo(g, co, rm); };
  ell(0, .84, .22, .15, .14, .30, col, PAINT); A.box(0, .82, -.30, .22, .09, .62, dk, PLASTIC); ell(0, .52, .05, .17, .20, .30, C(0x5b5f64), CHROME);
  A.box(0, .70, .58, .07, .62, .07, C(0x8a8e94), CHROME, -.42); A.box(0, 1.05, .46, .66, .035, .035, dk, PLASTIC); ell(0, .93, .60, .12, .12, .09, C(0xdfe6ee), LAMP);
  ell(0, 1.22, -.18, .21, .33, .16, sk, PLASTIC, .22); ell(0, 1.66, -.06, .135, .15, .16, C([0xf2f2f2, 0x111111, 0xc22020][i % 3]), PAINT);
  for (const s of [1, -1]) { A.box(s * .25, 1.20, .14, .09, .09, .52, sk, PLASTIC, .35); A.box(s * .16, .78, -.02, .13, .14, .5, C(0x222a3c), PLASTIC); A.box(s * .17, .52, -.12, .10, .46, .12, C(0x222a3c), PLASTIC); }
  if (i % 3 === 0) A.box(0, 1.12, -.72, .46, .44, .44, C(0xc23a12), PLASTIC); // baú de entrega
  A.box(0, .80, -.66, .18, .07, .05, C(0xd01408), TAIL); A.box(0, .62, -.74, .18, .13, .01, C(0xf0f0ec), PLASTIC);
  const g = new THREE.Group(), m = new THREE.Mesh(A.build(), mat()); m.castShadow = true; g.add(m); g.add(blob(.55, 1.9)); return g;
}
export function makePoliceCar() {
  const b = shape('sedan', 4.4, 1.8, 0xf0f1f2, { side: [0x12306e, .34, .66], roof: 0xf0f1f2 }), A = b.A, L = 4.4;
  for (const [sx, z] of [[-1, b.zf], [1, b.zf], [-1, b.zr], [1, b.zr]]) { const g = wheelGeo(b.r, .21, 'dark').clone(); g.applyMatrix4(new THREE.Matrix4().makeTranslation(sx * (b.plan(z / L) - .088), b.r, z)); for (const [n, d] of [['position', A.p], ['normal', A.n], ['color', A.c], ['aRM', A.r]]) { const arr = g.attributes[n].array; for (let q = 0; q < arr.length; q++) d.push(arr[q]); } }
  A.box(0, 1.49, -.22, 1.24, .05, .30, C(0x1a1b1d), PLASTIC); A.box(0, .55, L * .515, 1.1, .32, .08, C(0x1a1b1d), PLASTIC);
  const g = new THREE.Group(), m = new THREE.Mesh(A.build(), mat()); m.castShadow = true; g.add(m); g.add(blob(1.8, 4.4));
  const t = document.createElement('canvas'); t.width = 256; t.height = 48; const x = t.getContext('2d'); x.fillStyle = '#12306e'; x.font = 'bold 40px Arial'; x.textAlign = 'center'; x.fillText('POLÍCIA', 128, 38);
  const tm = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(t), transparent: true, polygonOffset: true, polygonOffsetFactor: -3 });
  const tr = new THREE.Mesh(new THREE.PlaneGeometry(.9, .17), tm); tr.position.set(0, .80, -L * .5 - .02); tr.rotation.y = Math.PI; g.add(tr);
  const mk = (x0, c) => { const q = new THREE.Mesh(new THREE.BoxGeometry(.54, .13, .26), new THREE.MeshBasicMaterial({ color: c })); q.position.set(x0, 1.57, -.22); g.add(q); return q; };
  g.userData.red = mk(-.31, 0xff2020); g.userData.blue = mk(.31, 0x3060ff); return g;
}
