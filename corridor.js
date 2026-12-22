// Corredor da rota ativa: pista com marcação no shader, defensas, postes, fiação,
// placas, passarelas, viadutos, túneis, outdoors. Montado em trechos de ~500 m.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';
import { NOISE, TIME, TUN, SKY_GLSL } from './look.js';
import { canvasTex, foliageTexture } from './textures.js';
import { hash } from './env.js';
void SKY_GLSL; void TIME; void foliageTexture;
const lerp = (a, b, t) => a + (b - a) * t;

export function styleOf(name) {
  if (/Lúcio Costa/i.test(name)) return 'orla';
  if (/Rodovia|Rio-Santos|RJ-0|BR-|Arco Metro|Rio-São Paulo|Estrada da Pedra|Japoré/i.test(name)) return 'rod';
  if (/Linha (Amarela|Vermelha)|Avenida Brasil|TransOl|Elevado|Viaduto|Túnel|Ponte|expressa|Fernando Mac|Ayrton|Freyssinet/i.test(name)) return 'exp';
  return 'av';
}

function crackTexture() {
  return canvasTex(512, 512, g => { g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 512); let s = 5; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 20; i++) { let x = R() * 512, y = R() * 512, a = R() * 6.28; g.strokeStyle = `rgba(0,0,0,${.35 + R() * .5})`; g.lineWidth = .8 + R() * 1.8; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 26; k++) { a += (R() - .5) * 1.1; x += Math.cos(a) * 9; y += Math.sin(a) * 9; g.lineTo(x, y); } g.stroke(); }
    for (let i = 0; i < 9; i++) { let x = R() * 512, y = R() * 512, a = R() * 6.28; g.strokeStyle = 'rgba(0,0,0,.62)'; g.lineWidth = 6; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 14; k++) { a += (R() - .5) * .5; x += Math.cos(a) * 16; y += Math.sin(a) * 16; g.lineTo(x, y); } g.stroke(); } });
}
export function createCorridor({ scene, look, env, MAP_DATA }) {
  // ---------------------------------------------------------------- materiais
  const crack = crackTexture(); crack.wrapS = crack.wrapT = THREE.RepeatWrapping; crack.colorSpace = THREE.NoColorSpace;
  const roadM = new THREE.MeshStandardMaterial({ roughness: .9, metalness: 0, envMap: look.env, envMapIntensity: .5 });
  roadM.onBeforeCompile = s => {
    s.uniforms.N = { value: NOISE }; s.uniforms.K = { value: crack }; s.uniforms.TK = TUN;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aP; attribute vec4 aI; varying vec2 vP; flat varying vec3 vI; varying float vT; varying float vH; varying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = aP; vI = aI.xyw; vT = aI.w; vH = aI.z; vW = (modelMatrix * vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vP; flat varying vec3 vI; varying float vT; varying float vH; varying vec3 vW; uniform float TK; uniform sampler2D N, K; float rgh; float tunL;
      float ln(float d, float w, float aa){ return clamp((w - abs(d)) / aa + .5, 0.0, 1.0) * min(1.0, w * 2.6 / aa); }`)
      .replace('#include <color_fragment>', `
        float x = vP.x, s_ = vP.y, L = vI.x + vI.y; float cd = length(vW - cameraPosition), nf = 1.0 - smoothstep(18.0, 90.0, cd);
        float n0 = texture2D(N, vW.xz * .012).r, n1 = texture2D(N, vW.xz * .11).g, n2 = mix(.5, texture2D(N, vW.xz * .83).b, nf), n3 = mix(.5, texture2D(N, vW.xz * 3.7).a, 1.0 - smoothstep(6.0, 34.0, cd));
        float lp = fract(x / 3.6 + L * .5) - .5, tk = exp(-pow((abs(lp) - .235) / .085, 2.0));
        vec3 c = mix(vec3(.098,.099,.104), vec3(.158,.155,.150), n0 * .55 + n1 * .45); c *= .66 + n2 * .34 + n3 * .36; c *= 1.0 - tk * .15; c += .012 * exp(-pow(lp / .07, 2.0));
        vec2 pc = vec2(floor(x / 3.6 + L * .5), floor(s_ / 11.0)); float ph = fract(sin(dot(pc, vec2(12.98, 78.23))) * 43758.5); if (ph > .93) { vec2 q = vec2(abs(lp) - .40, abs(fract(s_ / 11.0) - .5) - .3); if (max(q.x, q.y) < 0.0) c *= ph > .965 ? .68 : 1.22; }
        c *= mix(1.0, texture2D(K, vec2(x, s_) / 13.0).r, .55 * smoothstep(.38,.62, n0) * nf);
        rgh = .93 - tk * .12 - (1.0 - n2) * .06;
        float ax = fwidth(x) + .004, as_ = fwidth(s_) + .01, wear = .70 + .30 * smoothstep(.25,.6, n2 * .6 + n1 * .4); vec3 wh = vec3(.74,.74,.71), ye = vec3(.78,.47,.045); float mW = 0.0, mY = 0.0;
        float ed = L * 1.8 + .06; mW = max(mW, ln(abs(x) - ed, .075, ax)); float k = floor(x / 3.6 + L * .5 + .5), b = (k - L * .5) * 3.6;
        if (k > .5 && k < L - .5) { if (vI.y > .5 && abs(k - vI.y) < .5) mY = max(mY, ln(abs(x - b) - .17, .07, ax)); else { float f = fract(s_ / 12.0) * 12.0; float ds = clamp((4.0 - f) / as_ + .5, 0.0, 1.0) * clamp(f / as_ + .5, 0.0, 1.0); ds = mix(ds, .34, smoothstep(3.0, 9.0, as_)); mW = max(mW, ln(x - b, .065, ax) * ds); } }
        c = mix(c, wh * (.86 + n3 * .22), mW * wear); c = mix(c, ye * (.86 + n3 * .22), mY * wear); rgh = mix(rgh, .62, max(mW, mY));
        float sh = smoothstep(ed + .1, vH, abs(x)); c = mix(c, c * .72 + vec3(.022,.019,.014), sh * .8);
        diffuseColor.rgb = c; tunL = vT;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rgh;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        if (tunL > .5) { float u = fract(vP.y / 16.0) - .5; float pool = .34 + .66 * exp(-u * u * 13.0); reflectedLight.directDiffuse *= 0.0; reflectedLight.directSpecular *= 0.0; reflectedLight.indirectSpecular *= .15; reflectedLight.indirectDiffuse = diffuseColor.rgb * (vec3(1.0,.74,.42) * pool * 1.55 * mix(.16, 1.0, TK) + vec3(1.5,1.55,1.6) * exp(-(tunL - 1.0) / 6.0) * (1.0 - TK)); }`);
  };
  roadM.customProgramCacheKey = () => 'rmwroad';
  const solidM = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  solidM.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); s.uniforms.N = { value: NOISE }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform sampler2D N;').replace('#include <color_fragment>', '#include <color_fragment>\n float q = texture2D(N, vec2(vW.x + vW.z, vW.y * .35) * .21).g * .55 + texture2D(N, vec2(vW.x - vW.z, vW.y * 1.4) * .9).a * .45; diffuseColor.rgb *= .66 + q * .66;'); };
  const tunM = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  tunM.onBeforeCompile = s => { s.uniforms.N = { value: NOISE }; s.uniforms.TK = TUN; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aS; varying vec3 vS;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvS = aS;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vS; uniform float TK; uniform sampler2D N;').replace('#include <color_fragment>', `#include <color_fragment>
      if (vS.z < .5) { float n = texture2D(N, vec2(vS.x * .045, vS.y * .16)).g * .6 + texture2D(N, vec2(vS.x * .4, vS.y * .5)).a * .4; float u = fract(vS.x / 16.0) - .5; float lamp = .22 + 1.05 * exp(-(u * u * 14.0 + pow((vS.y - 4.9) * .33, 2.0))); float jn = smoothstep(.02,.05, abs(fract(vS.x / 6.0) - .5) * 2.0 * 3.0 + 0.0); diffuseColor.rgb *= (.60 + n * .75) * mix(.7, 1.0, jn) * (lamp * vec3(1.0,.80,.52) * 1.5 * mix(.14, 1.0, TK) + vec3(.80,.86,.95) * exp(vS.z / 6.0) * (1.0 - TK)); } // de fora o interior é escuro, só com a luz do dia entrando pela boca`); };
  const lampM = new THREE.MeshBasicMaterial({ color: new THREE.Color(5.2, 3.7, 1.9) });
  const boardMats = t => new THREE.MeshLambertMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: .16 });

  // ---------------------------------------------------------------- acumulador de geometria
  class Buf {
    constructor(o) { this.o = o; this.p = []; this.n = []; this.c = []; this.s = null; }
    v(q, n, c) { this.p.push(q[0] - this.o[0], q[1] - this.o[1], q[2] - this.o[2]); this.n.push(n[0], n[1], n[2]); this.c.push(c[0], c[1], c[2]); }
    quad(a, b, c, d, n, col) { this.v(a, n, col); this.v(b, n, col); this.v(c, n, col); this.v(a, n, col); this.v(c, n, col); this.v(d, n, col); }
    // caixa orientada: centro x,y,z; meia-larg. w (lateral), altura h, meia-prof. d (ao longo de dir)
    box(x, y0, z, w, h, d, dx, dz, col, tw = 1) { const rx = -dz, rz = dx, P = (a, b, y, k = 1) => [x + rx * a * w * k + dx * b * d * k, y, z + rz * a * w * k + dz * b * d * k], y1 = y0 + h, Q = [[-1, -1], [1, -1], [1, 1], [-1, 1]], A = Q.map(q => P(q[0], q[1], y0)), B = Q.map(q => P(q[0], q[1], y1, tw)), N = [[-dx, 0, -dz], [rx, 0, rz], [dx, 0, dz], [-rx, 0, -rz]]; for (let k = 0; k < 4; k++) { const m = (k + 1) & 3; this.quad(A[k], A[m], B[m], B[k], N[k], col); } this.quad(B[0], B[1], B[2], B[3], [0, 1, 0], col); this.quad(A[0], A[3], A[2], A[1], [0, -1, 0], col); }
    tube(a, b, r0, r1, col, sg = 6) { const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), up = Math.abs(D.y) > D.length() * .9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), u = new THREE.Vector3().crossVectors(D, up).normalize(), w = new THREE.Vector3().crossVectors(u, D).normalize(), P = (t, r, e) => [e[0] + (u.x * Math.cos(t) + w.x * Math.sin(t)) * r, e[1] + (u.y * Math.cos(t) + w.y * Math.sin(t)) * r, e[2] + (u.z * Math.cos(t) + w.z * Math.sin(t)) * r]; for (let k = 0; k < sg; k++) { const t0 = k / sg * 6.2832, t1 = (k + 1) / sg * 6.2832, tm = (t0 + t1) / 2; this.quad(P(t0, r0, a), P(t1, r0, a), P(t1, r1, b), P(t0, r1, b), [u.x * Math.cos(tm) + w.x * Math.sin(tm), u.y * Math.cos(tm) + w.y * Math.sin(tm), u.z * Math.cos(tm) + w.z * Math.sin(tm)], col); } }
    mesh(m) { if (!this.p.length) return null; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); if (this.s) g.setAttribute('aS', new THREE.Float32BufferAttribute(this.s, 3)); return new THREE.Mesh(g, m); }
  }
  const CONC = [.34, .33, .31], CONC2 = [.42, .41, .385], STEEL = [.36, .37, .38], GALV = [.44, .45, .455], DARK = [.05, .05, .055], YEL = [.80, .50, .03], WHT = [.72, .72, .70];

  // ---------------------------------------------------------------- textos/placas
  const signTex = {}; const cached = (k, w, h, f) => signTex[k] || (signTex[k] = canvasTex(w, h, f));
  const round = v => v < 950 ? Math.round(v / 100) * 100 + ' m' : v < 9500 ? (v / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(v / 1000) + ' km';
  const greenBoard = (rows, exit) => canvasTex(1024, 128 + rows.length * 118, (g, W, H) => { g.fillStyle = '#0a5c30'; g.fillRect(0, 0, W, H); const q = g.createLinearGradient(0, 0, W, H); q.addColorStop(0, 'rgba(255,255,255,.10)'); q.addColorStop(1, 'rgba(0,0,0,.16)'); g.fillStyle = q; g.fillRect(0, 0, W, H); g.strokeStyle = '#f4f4f0'; g.lineWidth = 11; g.beginPath(); g.roundRect(14, 14, W - 28, H - 28, 26); g.stroke(); g.fillStyle = '#f4f4f0'; if (exit) { g.fillStyle = '#e8b800'; g.fillRect(40, 36, 330, 84); g.fillStyle = '#111'; g.font = 'bold 66px Arial'; g.fillText('SAÍDA ' + exit, 58, 101); g.fillStyle = '#f4f4f0'; g.font = 'bold 150px Arial'; g.fillText('↗', W - 190, H - 52); }
    rows.forEach((r, i) => { const y = (exit ? 220 : 128) + i * 118; let f = 82; g.textAlign = 'left'; do { g.font = `bold ${f}px Arial`; f -= 4; } while (g.measureText(r[0]).width > (exit ? 760 : W - 330) && f > 34); g.fillText(r[0], 52, y); if (r[1]) { g.textAlign = 'right'; g.font = 'bold 82px Arial'; g.fillText(r[1], W - 52, y); g.textAlign = 'left'; } }); });
  const speedT = v => cached('v' + v, 256, 256, g => { g.fillStyle = '#c4161c'; g.beginPath(); g.arc(128, 128, 126, 0, 7); g.fill(); g.fillStyle = '#f6f6f2'; g.beginPath(); g.arc(128, 128, 98, 0, 7); g.fill(); g.fillStyle = '#111'; g.textAlign = 'center'; g.font = 'bold 104px Arial'; g.fillText(v, 128, 152); g.font = 'bold 34px Arial'; g.fillText('km/h', 128, 194); });
  const chevT = () => cached('ch', 128, 160, g => { g.fillStyle = '#e9b000'; g.fillRect(0, 0, 128, 160); g.fillStyle = '#111'; g.beginPath(); g.moveTo(22, 14); g.lineTo(62, 14); g.lineTo(112, 80); g.lineTo(62, 146); g.lineTo(22, 146); g.lineTo(72, 80); g.fill(); });
  const kmT = (n, br) => canvasTex(128, 192, g => { g.fillStyle = '#0a5c30'; g.fillRect(0, 0, 128, 192); g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(6, 6, 116, 180); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold 34px Arial'; g.fillText(br, 64, 52); g.fillText('km', 64, 98); g.font = 'bold 62px Arial'; g.fillText(n, 64, 162); });
  const ADS = [
    ['#c8102e', '#ffe14a', 'MATE GELADO', 'o sabor da praia'], ['#0b4ea2', '#ffffff', 'BANCO CARIOCA', 'seu crédito na hora'], ['#0f7a3d', '#fff36b', 'GUARANÁ SERRANO', 'gelado é melhor'], ['#1b1b1f', '#ff9a1f', 'PNEUS MARACA', '10x sem juros'], ['#f0c419', '#1b1b1b', 'FEIRÃO DO SEMINOVO', 'Av. Brasil, km 12'], ['#5b2a86', '#ffffff', 'FACULDADE GUANABARA', 'vestibular aberto'], ['#e65c00', '#ffffff', 'BISCOITO DA ORLA', 'doce ou salgado?'], ['#006d77', '#ffffff', 'RESIDENCIAL MIRANTE', '2 e 3 quartos com varanda'], ['#111827', '#7dd3fc', 'FM DO ASFALTO 101,9', 'aumenta o som'], ['#ffffff', '#c8102e', 'MOST WANTED', 'recompensa: R$ 1 milhão']];
  const adT = i => cached('ad' + i, 768, 320, (g, W, H) => { const [bg, fg, a, b] = ADS[i]; const q = g.createLinearGradient(0, 0, W, H); q.addColorStop(0, bg); q.addColorStop(1, bg); g.fillStyle = q; g.fillRect(0, 0, W, H); g.fillStyle = 'rgba(255,255,255,.10)'; g.beginPath(); g.arc(W * .86, H * .4, 210, 0, 7); g.fill(); g.fillStyle = 'rgba(0,0,0,.10)'; g.beginPath(); g.arc(W * .1, H * 1.1, 240, 0, 7); g.fill(); g.fillStyle = fg; let f = 96; do { g.font = `italic 900 ${f}px Arial`; f -= 4; } while (g.measureText(a).width > W - 80); g.fillText(a, 40, 165); g.font = 'bold 46px Arial'; g.fillText(b, 44, 240); });

  // ---------------------------------------------------------------- estado por rota
  let R = null, segs = new Map(), names = [], spots = [], places = [], SEG = 20; const G = new THREE.Group(); scene.add(G); let jobs = [];
  const nameAt = s => { let r = ''; for (const n of names) { if (n[0] <= s) r = n[1]; else break; } return r; };
  // distância (m) do ponto q até a boca de túnel mais próxima
  function boca(q) { const P = R.pts; let a = q, b = q; while (a > 0 && P[a - 1].tun) a--; while (b < P.length - 1 && P[b].tun) b++; return Math.min(R.cum[q] - R.cum[a], R.cum[b] - R.cum[q]); }
  function sample(s) { s = Math.max(0, Math.min(R.total - .01, s)); let lo = 0, hi = R.cum.length - 1; while (lo < hi - 1) { const m = (lo + hi) >> 1; if (R.cum[m] <= s) lo = m; else hi = m; } const a = R.pts[lo], b = R.pts[lo + 1], t = (s - R.cum[lo]) / (R.cum[lo + 1] - R.cum[lo] || 1); let dx = b.x - a.x, dz = b.z - a.z; const L = Math.hypot(dx, dz) || 1; return { x: a.x + dx * t, z: a.z + dz * t, y: lerp(a.y, b.y, t), dx: dx / L, dz: dz / L, half: lerp(a.half, b.half, t), idx: lo, tun: a.tun, br: a.br, ln: a.ln, onc: a.onc }; }
  const off = (c, o, y = 0) => [c.x - c.dz * o, c.y + y, c.z + c.dx * o];
  function setRoute(r) {
    for (const e of segs.values()) drop(e); segs = new Map(); jobs = []; R = r; names = r.names || []; places = []; spots = []; const P = R.pts;
    for (const p of MAP_DATA.places || []) { if (p.t !== 'suburb' && p.t !== 'town' && p.t !== 'village') continue; let bd = 1e18, bs = 0; for (let i = 0; i < P.length; i += 4) { const d = (P[i].x - p.p[0]) ** 2 + (P[i].z - p.p[1]) ** 2; if (d < bd) { bd = d; bs = R.cum[i]; } } if (Math.sqrt(bd) < 1700 && p.n.length <= 22) places.push([bs, p.n]); } places.sort((a, b) => a[0] - b[0]);
    // pontos fixos: saídas, pórticos, velocidade, km, outdoors
    const busy = [], free = (s, d) => busy.every(b => Math.abs(b - s) > d); if (R.toll) busy.push(R.toll, R.toll - 150, R.toll + 120); let lastE = -1e9;
    for (const e of R.exits) { if (e.k !== 'out' || !e.n) continue; const s = Math.max(60, e.s - 260); if (s - lastE < 420 || !free(s, 120)) continue; lastE = s; busy.push(s); spots.push([s, 'exit', e]); }
    for (let s = 900; s < R.total - 1200; s += 2400) for (const k of [0, 180, -180, 360]) if (free(s + k, 170) && !sample(s + k).tun) { busy.push(s + k); spots.push([s + k, 'gantry']); break; }
    for (let s = 420; s < R.total - 300; s += 1900) if (free(s, 60)) { busy.push(s); spots.push([s, 'speed']); }
    for (let s = 1000; s < R.total - 100; s += 1000) if (styleOf(nameAt(s)) === 'rod' && free(s, 25)) spots.push([s, 'km']);
    for (let s = 650; s < R.total - 300; s += 310) { const h = hash(Math.round(s), Math.round(P[0].x), 3), st = styleOf(nameAt(s)); if (h < (st === 'rod' ? .16 : st === 'orla' ? 0 : .42) && free(s, 70)) spots.push([s + h * 90, 'ad', h]); }
    spots.sort((a, b) => a[0] - b[0]);
  }
  function drop(e) { e.dead = true; if (!e.ob) return; G.remove(e.ob); e.ob.traverse(q => { if (q.geometry) q.geometry.dispose(); if (q.userData.tex) { q.userData.tex.dispose(); } if (q.userData.mat) q.material.dispose(); }); }

  // ---------------------------------------------------------------- um trecho
  function* build(k, e) {
    const P = R.pts, i0 = k * SEG, i1 = Math.min(P.length - 1, i0 + SEG); if (i0 >= P.length - 1) return null; const O = [P[i0].x, P[i0].y, P[i0].z], s0 = R.cum[i0], s1 = R.cum[i1], ob = new THREE.Group(); ob.position.set(...O);
    const add = (m, sh = true) => { if (m) { m.castShadow = sh; m.receiveShadow = true; ob.add(m); } return m; }, B = new Buf(O), T = new Buf(O), Lm = new Buf(O), wires = []; T.s = [];
    const at = (i, o, y = 0) => [P[i].x + P[i].nx * o, P[i].y + y, P[i].z + P[i].nz * o];
    { // pista
      const p = [], n = [], aP = [], aI = [], idx = [], cols = [-1, -.5, 0, .5, 1];
      for (let i = i0; i < i1; i++) for (const q of [i, i + 1]) { const g = (P[Math.min(P.length - 1, q + 1)].y - P[Math.max(0, q - 1)].y) / ((R.cum[Math.min(P.length - 1, q + 1)] - R.cum[Math.max(0, q - 1)]) || 1), h = P[q].half + .62; for (const c of cols) { const v = at(q, c * h, .02); p.push(v[0] - O[0], v[1] - O[1], v[2] - O[2]); const dx = P[q].nz, dz = -P[q].nx, l = Math.hypot(1, g); n.push(-dx * g / l, 1 / l, -dz * g / l); aP.push(c * h, R.cum[q] % 7920); aI.push(P[i].ln, P[i].onc, P[q].half, P[i].tun ? 1 + boca(q) : 0); } if (q === i + 1) { const b = p.length / 3 - 10; for (let c = 0; c < 4; c++) { const a = b + c, d = a + 5; idx.push(a, a + 1, d, a + 1, d + 1, d); } if (R.cum[i + 1] % 7920 < R.cum[i] % 7920) for (let c = 0; c < 5; c++) aP[(b + 5 + c) * 2 + 1] = R.cum[i] % 7920 + R.cum[i + 1] - R.cum[i]; } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('aP', new THREE.Float32BufferAttribute(aP, 2)); g.setAttribute('aI', new THREE.Float32BufferAttribute(aI, 4)); g.setIndex(idx); const m = new THREE.Mesh(g, roadM); m.material.side = THREE.DoubleSide; add(m, false);
    } yield;
    // perfis laterais
    const strip = (buf, i, sg, prof, col) => { for (let q = 0; q < prof.length - 1; q++) { const [a0, y0] = prof[q], [a1, y1] = prof[q + 1], c = prof[q][2] || col, A = at(i, sg * (P[i].half + a0), y0), Bb = at(i + 1, sg * (P[i + 1].half + a0), y0), C = at(i + 1, sg * (P[i + 1].half + a1), y1), D = at(i, sg * (P[i].half + a1), y1), dy = y1 - y0, da = a1 - a0, l = Math.hypot(dy, da) || 1; buf.quad(A, Bb, C, D, [-P[i].nx * sg * dy / l, da / l, -P[i].nz * sg * dy / l], c); } };
    const NJ = [[.55, 0], [.55, .08], [.74, .34], [.84, .86], [1.02, .86], [1.12, .34], [1.30, 0]], WB = [[.70, .42], [.62, .48], [.62, .54], [.70, .60], [.70, .64], [.62, .70], [.62, .76], [.70, .82]], CU = [[.55, 0, WHT], [.55, .17, CONC2], [.80, .17], [.80, .52], [1.02, .52], [1.02, .17], [3.6, .17]], CA = [[.55, 0, WHT], [.55, .18, CONC2], [.80, .18], [.80, .50], [1.02, .50], [1.02, .18, [.55, .54, .50]], [5.2, .18]];
    const gap = (s, sg) => R.exits.some(x => x.side === sg && (x.k === 'out' ? s >= x.s - 8 && s <= x.s + 48 : s >= x.s - 48 && s <= x.s + 8));
    const seaSide = i => { if (P[i].y > 14) return 0; for (const sg of [1, -1]) { let w = 0; for (const o of [70, 110, 160, 210]) { const q = at(i, sg * o), c = env.classAt(q[0], q[2]); if (c === 3 || c === 4) w++; } if (w >= 3) return sg; } return 0; };
    for (let i = i0; i < i1; i++) {
      const p = P[i], s = R.cum[i], ds = R.cum[i + 1] - s, st = p.br ? 'exp' : styleOf(nameAt(s + 1)), dx = p.nz, dz = -p.nx; if (p.tun) continue;
      for (const sg of [-1, 1]) {
        if (gap(s + ds / 2, sg)) { const n = Math.max(1, Math.round(ds / 2.2)); for (let q = 0; q < n; q++) { const c = sample(s + ds * (q + .5) / n), v = off(c, sg * (c.half + .55)), w = ds / n / 2 * .92; B.box(v[0], v[1], v[2], .24, .42, w, c.dx, c.dz, q & 1 ? [.70, .16, .04] : WHT, .8); B.box(v[0], v[1] + .42, v[2], .17, .40, w * .94, c.dx, c.dz, q & 1 ? [.70, .16, .04] : WHT, .85); } continue; }
        if (st === 'exp') strip(B, i, sg, NJ, CONC2);
        else if (st === 'rod') { strip(B, i, sg, WB, GALV); const n = Math.max(1, Math.round(ds / 4)); for (let q = 0; q < n; q++) { const c = sample(s + ds * q / n), v = off(c, sg * (c.half + .80), -.3); B.box(v[0], v[1], v[2], .06, 1.12, .09, c.dx, c.dz, STEEL); } }
        else strip(B, i, sg, st === 'orla' ? CA : CU, [.40, .39, .37]);
      }
      if (p.br) { // tabuleiro do viaduto e pilares
        const g0 = env.groundH(p.x, p.z), gh = p.y - g0; if (gh > 1.0) { for (const sg of [-1, 1]) strip(B, i, sg, [[1.30, 0], [1.30, -.35], [.7, -.5], [-.9, -1.75]], CONC); const a = at(i, -(p.half - .9), -1.75), b = at(i, p.half - .9, -1.75), c = at(i + 1, P[i + 1].half - .9, -1.75), d = at(i + 1, -(P[i + 1].half - .9), -1.75); B.quad(a, d, c, b, [0, -1, 0], [.24, .235, .225]); }
        if (gh > 3 && Math.floor(s / 34) !== Math.floor((s + ds) / 34)) { const w = p.half; B.box(p.x, p.y - 2.9, p.z, w * .82, 1.15, 1.0, dx, dz, CONC); for (const o of w > 8 ? [-w * .48, w * .48] : [0]) { const v = at(i, o), gy = env.rawH(v[0], v[2]); B.box(v[0], gy - 3, v[2], .85, p.y - 2.9 - gy + 3, .85, dx, dz, CONC); } }
      }
    } yield;
    // ---- postes, fiação, coqueiros da orla, balizas
    const cls = (c, o) => { const v = off(c, o); return env.classAt(v[0], v[2]); }, urb = c => cls(c, 40) === 2 || cls(c, -40) === 2 || cls(c, 90) === 2 || cls(c, -90) === 2;
    let pw = null; for (let q = Math.ceil(s0 / 38); q * 38 < s1; q++) {
      const s = q * 38, c = sample(s), st = c.br ? 'exp' : styleOf(nameAt(s)); if (c.tun) { pw = null; continue; } const near = R.exits.some(x => Math.abs(x.s - s) < 60);
      if (st !== 'rod' || urb(c)) { // poste de luz: braço sobre a pista, alternado
        const sg = q & 1 ? 1 : -1, o = c.half + (st === 'exp' ? 1.55 : 1.9), v = off(c, sg * o), H = st === 'exp' ? 11.5 : 9.2, col = st === 'orla' ? [.50, .51, .52] : STEEL, t = [v[0], v[1] + H, v[2]], a = off(c, sg * (o - 2.6), H + .55), m = off(c, sg * (o - .9), H + .42); if (!gap(s, sg)) { B.tube([v[0], v[1] - .6, v[2]], t, .13, .075, col); B.tube(t, m, .06, .05, col, 4); B.tube(m, a, .05, .045, col, 4); B.box(a[0], a[1] - .09, a[2], .42, .13, .15, c.dx, c.dz, [.30, .31, .32]); }
      }
      if ((st === 'av' || (st === 'rod' && hash(Math.floor(s / 1900), 7) < .7)) && !c.br && !near) { // poste de concreto com fiação
        const o = c.half + 4.6, v = off(c, o); v[1] = env.groundH(v[0], v[2]); B.tube([v[0], v[1] - .5, v[2]], [v[0], v[1] + 9.6, v[2]], .19, .12, [.40, .39, .37]); B.box(v[0], v[1] + 9.0, v[2], 1.15, .12, .07, c.dx, c.dz, [.32, .29, .25]); if (q % 4 === 0) { const w = off(c, o - .45); B.tube([w[0], v[1] + 7.0, w[2]], [w[0], v[1] + 8.1, w[2]], .27, .27, [.30, .32, .33], 8); } for (const w of [-1, 0, 1]) B.box(v[0] - c.dz * w, v[1] + 9.12, v[2] + c.dx * w, .05, .18, .05, 1, 0, [.45, .30, .20]);
        if (pw) for (const [y, w] of [[9.3, -1], [9.3, 0], [9.3, 1], [6.9, .15], [6.6, .15], [6.45, .2], [6.2, .1]]) { const sag = y > 8 ? .55 : .8 + hash(q, y * 10) * .5; for (let u = 0; u < 6; u++) for (const t of [u / 6, (u + 1) / 6]) wires.push(lerp(pw[0] - pw[3] * w, v[0] - c.dz * w, t) - O[0], lerp(pw[1], v[1], t) + y - Math.sin(Math.PI * t) * sag - O[1], lerp(pw[2] + pw[4] * w, v[2] + c.dx * w, t) - O[2]); } pw = [v[0], v[1], v[2], c.dz, c.dx];
      } else pw = null;
      if (q % 6 === 0) yield;
    }
    // ---- curvas: placas de chevron
    for (let i = Math.max(1, i0); i < i1; i++) { const p = P[i]; if (p.tun || p.vcurve > 62) continue; const a = P[i - 1], b = P[Math.min(P.length - 1, i + 1)], cr = (p.x - a.x) * (b.z - p.z) - (p.z - a.z) * (b.x - p.x), sg = cr > 0 ? -1 : 1, v = at(i, sg * (p.half + 1.55), 1.05), m = new THREE.Mesh(new THREE.PlaneGeometry(.95, 1.2), chM()); m.position.set(v[0] - O[0], v[1] + .5 - O[1], v[2] - O[2]); m.rotation.y = Math.atan2(p.nz, -p.nx) + Math.PI; if (sg > 0) { m.scale.x = -1; } ob.add(m); B.tube([v[0], v[1] - 1.4, v[2]], [v[0], v[1] + .9, v[2]], .045, .045, GALV, 5); }
    // ---- placas
    const board = (tex, w, h, c, o, y, own, yaw = 0) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), boardMats(tex)); m.userData.mat = true; if (own) m.userData.tex = tex; const v = off(c, o, y); m.position.set(v[0] - O[0], v[1] - O[1], v[2] - O[2]); m.rotation.y = Math.atan2(c.dx, c.dz) + Math.PI + yaw; add(m, false); const bk = new THREE.Mesh(m.geometry, backM); bk.position.copy(m.position); bk.rotation.y = m.rotation.y + Math.PI; bk.translateZ(.03); add(bk); return m; };
    for (const [s, t, x] of spots) { if (s < s0 || s >= s1) continue; const c = sample(s); if (c.tun) continue; const H = c.half;
      if (t === 'exit') { const o = x.side * (H + 3.6), tx = greenBoard([[x.n]], x.num || ''); board(tx, 5.6, 5.6 * tx.image.height / 1024, c, o, 5.9, true); for (const w of [-1.9, 1.9]) { const v = off(c, o + w), gy = Math.min(v[1], env.groundH(v[0], v[2])); B.tube([v[0], gy - .5, v[2]], [v[0], v[1] + 7.1, v[2]], .10, .09, GALV); } }
      else if (t === 'gantry') { const rows = []; let last = s + 500; for (const [ps, n] of places) { if (rows.length >= 2) break; if (ps > last + 700) { rows.push([n, round(ps - s)]); last = ps; } } rows.push([R.to, round(Math.max(300, R.total - 150 - s))]); const tx = greenBoard(rows), w = 8.6, h = w * tx.image.height / 1024; board(tx, w, h, c, Math.min(2, H * .2), 6.5 + h / 2, true);
        for (const sg of [-1, 1]) { const v = off(c, sg * (H + 1.65), -.6); B.tube(v, [v[0], v[1] + 9.4, v[2]], .20, .17, GALV, 8); } for (const y of [7.0, 8.4]) B.tube(off(c, -(H + 1.65), y), off(c, H + 1.65, y), .08, .08, GALV, 5); const n = Math.round(H * 2 / 1.6); for (let q = 0; q < n; q++) { const a = -(H + 1.65) + (2 * H + 3.3) * q / n, b = -(H + 1.65) + (2 * H + 3.3) * (q + 1) / n; B.tube(off(c, a, q & 1 ? 7 : 8.4), off(c, b, q & 1 ? 8.4 : 7), .04, .04, GALV, 4); } }
      else if (t === 'speed') { const st = styleOf(nameAt(s)); board(speedT(st === 'rod' ? 100 : st === 'exp' ? 90 : 70), 1.15, 1.15, c, H + 1.9, 2.75, false); const v = off(c, H + 1.9, -.4); B.tube(v, [v[0], v[1] + 3.4, v[2]], .05, .05, GALV, 6); }
      else if (t === 'km') { const n = nameAt(s), br = /Dutra/.test(n) ? 'BR-116' : /Rio-Santos|Raphael|Tramujas/.test(n) ? 'BR-101' : 'RJ'; board(kmT(String(Math.round(s / 1000)), br), .8, 1.2, c, H + 1.7, 1.5, true); const v = off(c, H + 1.7, -.4); B.tube(v, [v[0], v[1] + 1.9, v[2]], .04, .04, GALV, 5); }
      else if (t === 'ad') { const sg = x < .2 ? -1 : 1, o = sg * (H + 11), v = off(c, o); if (env.classAt(v[0], v[2]) === 3) continue; const gy = env.groundH(v[0], v[2]), i = (hash(Math.round(s), 5) * ADS.length) | 0; const m = board(adT(i), 11, 4.58, c, o, gy - c.y + 9.2, false, -sg * .32); void m; B.tube([v[0], gy - 1, v[2]], [v[0], gy + 7, v[2]], .34, .30, STEEL, 8); B.box(v[0], gy + 6.6, v[2], 5.4, .22, .5, c.dx, c.dz, STEEL); } } yield;
    // ---- quiosques e calçadão da orla
    for (let q = Math.ceil(s0 / 230); q * 230 < s1; q++) { const s = q * 230 + 40, c = sample(s); if (styleOf(nameAt(s)) !== 'orla' || c.tun) continue; const sd = seaSide(c.idx); if (!sd) continue; const v = off(c, sd * (c.half + 9)); v[1] = env.groundH(v[0], v[2]); const cc = [[.75, .60, .10], [.12, .34, .55], [.62, .12, .10], [.12, .42, .24]][q % 4]; B.box(v[0], v[1], v[2], 1.7, 2.5, 2.6, c.dx, c.dz, [.62, .60, .55]); B.box(v[0], v[1] + 1.05, v[2], 1.78, .12, 2.7, c.dx, c.dz, [.35, .22, .12]); B.box(v[0], v[1] + 2.5, v[2], 3.0, .16, 4.2, c.dx, c.dz, cc); B.box(v[0], v[1] + 2.66, v[2], 2.5, .4, 3.4, c.dx, c.dz, cc, .5);
      for (let u = 0; u < 4; u++) { const w = off(sample(s - 7.5 + u * 5), sd * (c.half + 14 + (u & 1) * 2)); w[1] = env.groundH(w[0], w[2]); B.tube(w, [w[0], w[1] + 2.3, w[2]], .035, .035, WHT, 4); for (let a = 0; a < 8; a++) { const A = a / 8 * 6.283, b = (a + 1) / 8 * 6.283; B.v([w[0], w[1] + 2.55, w[2]], [0, 1, 0], a & 1 ? cc : WHT); B.v([w[0] + Math.cos(A) * 1.5, w[1] + 2.1, w[2] + Math.sin(A) * 1.5], [0, 1, 0], a & 1 ? cc : WHT); B.v([w[0] + Math.cos(b) * 1.5, w[1] + 2.1, w[2] + Math.sin(b) * 1.5], [0, 1, 0], a & 1 ? cc : WHT); } } }
    // ---- passarelas reais (OSM) que cruzam a pista
    for (const fb of footbridges(i0, i1)) { const { c, ax, az, l0, l1 } = fb, y = c.y + 6.0, cc = [[.70, .42, .04], [.10, .30, .52], [.16, .40, .24], [.55, .56, .56]][Math.floor(hash(Math.round(c.x), Math.round(c.z)) * 4)], A = [c.x + ax * l0, y, c.z + az * l0], D = [c.x + ax * l1, y, c.z + az * l1], L = l1 - l0, mx = (A[0] + D[0]) / 2, mz = (A[2] + D[2]) / 2; B.box(mx, y - .35, mz, 1.35, .35, L / 2, ax, az, CONC2); const n = Math.round(L / 2.4), rx = -az * 1.3, rz = ax * 1.3;
      for (const sg of [-1, 1]) { const q = (t, h) => [lerp(A[0], D[0], t) + rx * sg, y + h, lerp(A[2], D[2], t) + rz * sg]; B.tube(q(0, 1.15), q(1, 1.15), .05, .05, cc, 4); B.tube(q(0, 2.5), q(1, 2.5), .05, .05, cc, 4); for (let k2 = 0; k2 <= n; k2++) { B.tube(q(k2 / n, 0), q(k2 / n, 2.5), .04, .04, cc, 4); if (k2 < n) B.tube(q(k2 / n, k2 & 1 ? 2.5 : 0), q((k2 + 1) / n, k2 & 1 ? 0 : 2.5), .03, .03, cc, 4); } } B.box(mx, y + 2.5, mz, 1.5, .07, L / 2, ax, az, [.36, .38, .39]);
      for (const E of [A, D]) { const gy = env.groundH(E[0], E[2]); B.box(E[0], gy - 1, E[2], .5, y - .35 - gy + 1, .5, ax, az, CONC); } for (const [E, sg] of [[A, -1], [D, 1]]) { const gy = env.groundH(E[0], E[2]), dx = -az, dz = ax, H = y - gy; let px = E[0], pz = E[2], py = y; for (let r = 0; r < 2; r++) { const ln = Math.min(24, H * 3.4), ex = px + dx * ln * (r ? -1 : 1), ez = pz + dz * ln * (r ? -1 : 1), ey = py - H / 2; const w = 1.2, o = sg * (r ? 2.6 : 0), X = ax * o, Z = az * o; B.quad([px + X - ax * w, py, pz + Z - az * w], [px + X + ax * w, py, pz + Z + az * w], [ex + X + ax * w, ey, ez + Z + az * w], [ex + X - ax * w, ey, ez + Z - az * w], [0, 1, 0], CONC2); for (const g2 of [-1, 1]) B.quad([px + X + ax * w * g2, py - .2, pz + Z + az * w * g2], [ex + X + ax * w * g2, ey - .2, ez + Z + az * w * g2], [ex + X + ax * w * g2, ey + 1.1, ez + Z + az * w * g2], [px + X + ax * w * g2, py + 1.1, pz + Z + az * w * g2], [ax * g2, 0, az * g2], cc); B.box(ex + X, gy - 1, ez + Z, .3, ey - gy + 1, .3, 1, 0, CONC); px = ex; pz = ez; py = ey; } } }
    yield;
    // ---- túneis
    const tq = (a, b, c, d, n, col, S) => { T.quad(a, b, c, d, n, col); for (const q of [0, 1, 2, 0, 2, 3]) T.s.push(S[q][0], S[q][1], -boca(S[q][0] > sMeio ? iq + 1 : iq)); }; let iq = 0, sMeio = 0;
    for (let i = i0; i < i1; i++) { if (!P[i].tun) continue; iq = i; sMeio = (R.cum[i] + R.cum[i + 1]) / 2; const pr = h => [[h + 1.25, 0], [h + 1.35, 2.3], [h + 1.35, 4.0], [h * .86 + .9, 5.6], [h * .5, 6.5], [0, 6.85]], A = pr(P[i].half), Bb = pr(P[i + 1].half), sA = R.cum[i], sB = R.cum[i + 1]; for (const sg of [-1, 1]) for (let q = 0; q < 5; q++) { const a = at(i, sg * A[q][0], A[q][1]), b = at(i + 1, sg * Bb[q][0], Bb[q][1]), c = at(i + 1, sg * Bb[q + 1][0], Bb[q + 1][1]), d = at(i, sg * A[q + 1][0], A[q + 1][1]), col = q === 0 ? [.62, .60, .54] : q === 1 ? [.40, .385, .35] : [.24, .23, .21]; tq(a, b, c, d, [0, 0, 1], col, [[sA, A[q][1], 0], [sB, A[q][1], 0], [sB, A[q + 1][1], 0], [sA, A[q + 1][1], 0]]); }
      for (const sg of [-1, 1]) { strip(B, i, sg, [[.62, 0], [.62, .22], [1.3, .22]], CONC2); const a = at(i, sg * (P[i].half + 1.33), 2.32), b = at(i + 1, sg * (P[i + 1].half + 1.33), 2.32), c = [b[0], b[1] + .16, b[2]], d = [a[0], a[1] + .16, a[2]]; tq(a, b, c, d, [0, 0, 1], [.55, .30, .02], [[sA, 4, 0], [sB, 4, 0], [sB, 4, 0], [sA, 4, 0]]); }
      const n = Math.ceil(sA / 8), m = Math.floor(sB / 8); for (let q = n; q <= m; q++) { const c = sample(q * 8); if (!c.tun) continue; for (const sg of [-1, 1]) { const v = off(c, sg * (c.half * .80), 5.55); Lm.box(v[0], v[1], v[2], .16, .10, 1.5, c.dx, c.dz, [1, 1, 1]); } if (q % 14 === 0) { const v = off(c, 0, 5.75); T.p.length; B.tube([v[0] - c.dx * 1.6, v[1], v[2] - c.dz * 1.6], [v[0] + c.dx * 1.6, v[1], v[2] + c.dz * 1.6], .42, .42, [.30, .31, .32], 10); } }
      // emboque
      for (const [q, dir] of [[i, -1], [i + 1, 1]]) { const nb = P[q + (dir < 0 ? -1 : 0)]; if (nb && nb.tun) continue; const p = P[q], h = p.half, dx = p.nz * dir, dz = -p.nx * dir, w = h + 8, H = 10.4, D = 1.4, O2 = pr(h), V = (o, y, d) => [p.x + p.nx * o + dx * d, p.y + y, p.z + p.nz * o + dz * d]; const n1 = [dx, 0, dz], cc = [.40, .385, .355];
        for (const sg of [-1, 1]) { for (let u = 0; u < 5; u++) B.quad(V(sg * O2[u][0], O2[u][1], D), V(sg * w, u === 0 ? -1.5 : O2[u][1] / 6.85 * H, D), V(sg * w * (u === 4 ? .0 : 1), O2[u + 1][1] / 6.85 * H, D), V(sg * O2[u + 1][0], O2[u + 1][1], D), n1, cc); B.quad(V(sg * w, 6, D), V(sg * w, H, D), V(0, H, D), V(0, 6.85, D), n1, cc); B.quad(V(sg * w, -1.5, D), V(sg * w, H, D), V(sg * w, H, -15), V(sg * w, -1.5, -15), [p.nx * sg, 0, p.nz * sg], CONC);
          for (let u = 0; u < 5; u++) B.quad(V(sg * O2[u][0], O2[u][1], D), V(sg * O2[u + 1][0], O2[u + 1][1], D), V(sg * O2[u + 1][0], O2[u + 1][1], -1), V(sg * O2[u][0], O2[u][1], -1), n1, CONC);
          B.quad(V(0, -8, D), V(sg * w, -8, D), V(sg * w, -.06, D), V(0, -.06, D), n1, cc); // rodapé: fecha a fresta quando a pista chega por viaduto
          let py = H; for (let u = 0; u < 5; u++) { const o0 = w + u * 4.4, o1 = o0 + 4.4, y1 = H - (u + 1) * 2.0; B.quad(V(sg * o0, -8, D), V(sg * o1, -8, D), V(sg * o1, y1, D), V(sg * o0, py, D), n1, CONC); py = y1; } }
        B.quad(V(-w, H, D), V(w, H, D), V(w, H, -15), V(-w, H, -15), [0, 1, 0], CONC); B.box(p.x + dx * (D + .15), p.y + H - .9, p.z + dz * (D + .15), w, .9, .25, dx, dz, CONC2);
        if (dir < 0) { const tn = (names.length ? nameAt(R.cum[q] + 60) : '') || 'TÚNEL', tl = /T[úu]nel/i.test(tn) ? tn.replace('Engenheiro', 'Eng.').replace('Vice-Presidente da República', 'Pres.') : 'TÚNEL'; const t = canvasTex(1024, 96, g => { g.fillStyle = '#0a5c30'; g.fillRect(0, 0, 1024, 96); g.fillStyle = '#fff'; g.textAlign = 'center'; let f = 60; do { g.font = `bold ${f}px Arial`; f -= 3; } while (g.measureText(tl.toUpperCase()).width > 980); g.fillText(tl.toUpperCase(), 512, 68); }); const m = new THREE.Mesh(new THREE.PlaneGeometry(13, 1.22), boardMats(t)); m.userData.mat = true; m.userData.tex = t; m.position.set(p.x + dx * (D + .45) - O[0], p.y + 8.35 - O[1], p.z + dz * (D + .45) - O[2]); m.rotation.y = Math.atan2(dx, dz); ob.add(m); } }
    } yield;
    if (R.toll && R.toll >= s0 && R.toll < s1) toll(B, ob, O);
    add(B.mesh(solidM)); { const m = add(T.mesh(tunM), true); if (m) m.receiveShadow = false; } add(Lm.mesh(lampM), false); if (wires.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)); ob.add(new THREE.LineSegments(g, env.wireMat)); }
    return ob;
  }
  let chMat = null; const chM = () => chMat || (chMat = boardMats(chevT())); const backM = new THREE.MeshLambertMaterial({ color: 0x6c7074 });
  function toll(B, ob, O) { const c = sample(R.toll), H = c.half; for (const [u, h] of [[0, 6.3]]) { const v = off(c, 0, h); void u; B.box(v[0], v[1], v[2], H + 9, 1.2, 6.5, c.dx, c.dz, [.66, .65, .61]); B.box(v[0], v[1] + 1.2, v[2], H + 9.4, .25, 6.9, c.dx, c.dz, [.75, .52, .05]); }
    for (const sg of [-1, 1]) for (const o of [H + 2.0, H + 7.6]) { for (const d of [-4.5, 4.5]) { const v = off(c, sg * o, -.4); B.box(v[0] + c.dx * d, v[1], v[2] + c.dz * d, .35, 6.8, .35, c.dx, c.dz, CONC2); } const v = off(c, sg * o); B.box(v[0], v[1], v[2], .95, 1.05, 1.9, c.dx, c.dz, [.75, .52, .05]); B.box(v[0], v[1] + 1.05, v[2], .9, 1.05, 1.8, c.dx, c.dz, [.06, .08, .10]); B.box(v[0], v[1] + 2.1, v[2], 1.05, .35, 2.1, c.dx, c.dz, [.66, .65, .61]); }
    const t = canvasTex(1024, 96, g => { g.fillStyle = '#0a5c30'; g.fillRect(0, 0, 1024, 96); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold 58px Arial'; g.fillText('PEDÁGIO · LINHA AMARELA', 512, 68); }); const m = new THREE.Mesh(new THREE.PlaneGeometry(H * 2 + 10, 1.15), boardMats(t)); m.userData.mat = true; m.userData.tex = t; const v = off(c, 0, 6.9); m.position.set(v[0] - c.dx * 6.6 - O[0], v[1] - O[1], v[2] - c.dz * 6.6 - O[2]); m.rotation.y = Math.atan2(c.dx, c.dz) + Math.PI; ob.add(m);
    for (let k = 0; k < Math.floor(H * 2 / 3.6); k++) { const o = (k - (Math.floor(H * 2 / 3.6) - 1) / 2) * 3.6, w = off(c, o, 5.9); B.box(w[0] - c.dx * 6.2, w[1], w[2] - c.dz * 6.2, .35, .45, .1, c.dx, c.dz, [.05, .9, .15]); } }
  // cruzamentos com passarelas do OSM
  function footbridges(i0, i1) {
    const out = [], seen = new Set(), P = R.pts; for (let i = i0; i < i1; i++) { const a = P[i], b = P[i + 1], tl = env.tile(env.T_(a.x), env.T_(a.z)); if (!tl || a.tun) continue; if (!tl.fb) { tl.fb = []; const S = tl.s, ox = tl.i * env.TS + env.TS / 2, oz = tl.j * env.TS + env.TS / 2; let q = 0; while (q < S.length) { const ty = S[q] & 15, n = S[q + 1]; q += 2; if (ty === 7) { const w = []; for (let k = 0; k < n; k++) w.push([S[q + k * 2] / 4 + ox, S[q + k * 2 + 1] / 4 + oz]); tl.fb.push(w); } q += n * 2; } }
      for (const w of tl.fb) for (let k = 0; k < w.length - 1; k++) { const p = w[k], r = w[k + 1], d1x = b.x - a.x, d1z = b.z - a.z, d2x = r[0] - p[0], d2z = r[1] - p[1], D = d1x * d2z - d1z * d2x; if (Math.abs(D) < 1e-6) continue; const t = ((p[0] - a.x) * d2z - (p[1] - a.z) * d2x) / D, u = ((p[0] - a.x) * d1z - (p[1] - a.z) * d1x) / D; if (t < 0 || t >= 1 || u < 0 || u > 1) continue; const L2 = Math.hypot(d2x, d2z), L1 = Math.hypot(d1x, d1z), sn = Math.abs(D) / L1 / L2; if (sn < .6) continue; const c = sample(R.cum[i] + L1 * t), key = Math.round(c.s || R.cum[i] / 40); if (seen.has(key)) continue; seen.add(key); const m = c.half + 4; out.push({ c, ax: d2x / L2, az: d2z / L2, l0: -Math.min(60, Math.max(m, u * L2)), l1: Math.min(60, Math.max(m, (1 - u) * L2)) }); } } return out;
  }

  // ---------------------------------------------------------------- streaming
  function update(s, ms, all) { lampM.color.setRGB(5.2, 3.7, 1.9).multiplyScalar(.3 + .7 * TUN.value);
    if (!R) return; let i = 0; { let lo = 0, hi = R.cum.length - 1; while (lo < hi - 1) { const m = (lo + hi) >> 1; if (R.cum[m] <= s) lo = m; else hi = m; } i = lo; } const kc = Math.floor(i / SEG), n = Math.ceil((R.pts.length - 1) / SEG), order = [0, 1, 2, -1, 3, 4, 5, 6, 7, 8]; 
    for (const o of order) { const k = kc + o; if (k < 0 || k >= n || segs.has(k)) continue; const p = R.pts[Math.min(R.pts.length - 1, k * SEG)], q = R.pts[Math.min(R.pts.length - 1, (k + 1) * SEG)]; if (R.cum[k * SEG] > s + 3600) continue; if (env.tile(env.T_(p.x), env.T_(p.z)) === null || env.tile(env.T_(q.x), env.T_(q.z)) === null) continue; const e = { k, ob: null, dead: false }; segs.set(k, e); jobs.push({ g: build(k, e), e }); }
    for (const [k, e] of segs) if (k < kc - 2 || k > kc + 11) { drop(e); segs.delete(k); }
    const t = performance.now(); while (jobs.length && (all || performance.now() - t < ms)) { const j = jobs[0]; if (j.e.dead) { jobs.shift(); continue; } let r; try { r = j.g.next(); } catch (x) { console.error('corredor', x); r = { done: true }; } if (r.done) { jobs.shift(); if (r.value && !j.e.dead) { j.e.ob = r.value; G.add(r.value); r.value.updateMatrixWorld(true); r.value.traverse(q => { q.matrixAutoUpdate = false; }); } } }
  }
  // portais de checkpoint
  // faixa do pórtico: um letreiro central + setas (ou xadrez na chegada), desenhada na proporção real
  const bars = new Map(), BH = 1.7;
  function gateBar(w, fin) {
    const k = Math.round(w * 2) / 2 + (fin ? 'f' : 'c'); if (bars.has(k)) return bars.get(k); const H = 160, W = Math.round(w / BH * H);
    const t = canvasTex(W, H, g => { const am = fin ? '#ffffff' : '#ffc928', txt = fin ? 'CHEGADA' : 'CHECKPOINT'; g.fillStyle = '#121417'; g.fillRect(0, 0, W, H); g.fillStyle = am; g.fillRect(0, 0, W, 9); g.fillRect(0, H - 9, W, 9);
      let f = 104; g.textAlign = 'center'; g.textBaseline = 'middle'; do { g.font = `italic 900 ${f}px "Arial Black", Arial, sans-serif`; f -= 4; } while (g.measureText(txt).width > W * .62 && f > 30); const m = g.measureText(txt).width / 2 + 46; g.fillText(txt, W / 2, H / 2 + 5);
      if (fin) { for (const sg of [-1, 1]) for (let x = m; x < W / 2; x += 28) for (let y = 0; y < 5; y++) { g.fillStyle = ((x - m) / 28 + y) & 1 ? '#121417' : '#fff'; g.fillRect(W / 2 + (sg > 0 ? x : -x - 28), 10 + y * 28, 28, 28); } }
      else for (const sg of [-1, 1]) for (let q = 0, x = m; x < W / 2 - 40; q++, x += 62) { g.globalAlpha = Math.max(.25, 1 - q * .16); g.beginPath(); const X = u => W / 2 + sg * (x + u); g.moveTo(X(34), 34); g.lineTo(X(60), 34); g.lineTo(X(26), H / 2); g.lineTo(X(60), H - 34); g.lineTo(X(34), H - 34); g.lineTo(X(0), H / 2); g.fill(); } g.globalAlpha = 1; });
    bars.set(k, t); return t;
  }
  function buildGate(s, color) {
    const c = sample(s), fin = color === 0x66ff7a, grp = new THREE.Group(), H = c.half, X = H + 1.15, W = 2 * X + .5, cor = new THREE.Color(fin ? 0x7dffa0 : 0xffc928).multiplyScalar(1.15), mat = new THREE.MeshBasicMaterial({ color: cor.clone() }), bm = new THREE.MeshBasicMaterial({ map: gateBar(W, fin) });
    const dk = new THREE.MeshLambertMaterial({ color: 0x50555b }), cb = new THREE.MeshLambertMaterial({ color: 0x9a968c }), D = [], B = [], L = [], o = new THREE.Object3D(); grp.position.set(c.x, c.y, c.z); grp.rotation.y = Math.atan2(c.dx, c.dz);
    const bx = (A, w, h, d, x, y, z, rx = 0) => { o.position.set(x, y, z); o.rotation.x = rx; o.scale.set(w, h, d); o.updateMatrix(); A.push(o.matrix.clone()); };
    for (const sg of [-1, 1]) { bx(B, .9, 1.0, 1.3, sg * X, .35, 0); // base de concreto, duas colunas e travamento
      for (const z of [-.36, .36]) bx(D, .15, 7.6, .15, sg * X, 4.4, z); for (let q = 0; q < 6; q++) bx(D, .07, 1.38, .07, sg * X, 1.5 + q * 1.12, 0, q & 1 ? .56 : -.56);
      bx(L, .10, 5.2, .10, sg * (X - .13), 3.6, -.46); }
    for (const y of [6.35, 8.2]) bx(D, W, .14, .86, 0, y, 0); bx(D, W, BH, .3, 0, 7.28, 0);
    for (const [A, m] of [[D, dk], [B, cb], [L, mat]]) { const q = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), m, A.length); A.forEach((M, k) => q.setMatrixAt(k, M)); q.computeBoundingSphere(); q.castShadow = m !== mat; grp.add(q); }
    for (const z of [-1, 1]) { const f = new THREE.Mesh(new THREE.PlaneGeometry(W, BH), bm); f.position.set(0, 7.28, z * .45); f.rotation.y = z < 0 ? Math.PI : 0; grp.add(f); }
    G.add(grp); return { grp, s, set passado(v) { mat.color.copy(cor); if (v) mat.color.setRGB(.25, 1.15, .4); bm.color.setRGB(v ? .45 : 1, v ? 1 : 1, v ? .55 : 1); } }; // cruzado = luzes verdes
  }
  return { group: G, setRoute, update, buildGate, sample, nameAt, get pending() { return jobs.length; }, segs, ready(s) { let i = 0; while (i < R.cum.length - 1 && R.cum[i + 1] < s) i++; const e = segs.get(Math.floor(i / SEG)); return !!(e && e.ob); } };
}
