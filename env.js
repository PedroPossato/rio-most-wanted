// Ambiente real: relevo (Copernicus), cobertura do solo (ESA WorldCover), prédios
// (Microsoft/OSM), ruas (OSM). Tudo é montado em blocos ao redor do jogador.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';
import { SKY_GLSL, NOISE, TIME } from './look.js';
import { facadeArray, foliageTexture, impostorTexture, L_ } from './textures.js';

const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => v < a ? a : v > b ? b : v, sst = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const hash = (x, y, s = 0) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

async function load(url) {
  const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(url + ' ' + r.status);
  const ab = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const n = new DataView(ab).getUint32(0, true), m = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 4, n))), o = { meta: m }, T = { i2: Int16Array, u2: Uint16Array, u1: Uint8Array };
  for (const k in m) if (Array.isArray(m[k])) o[k] = new T[m[k][2]](ab, 4 + n + m[k][0], m[k][1]); return o;
}
function undelta(d, nx, nz) { const h = new Float32Array(nx * nz); for (let j = 0; j < nz; j++) { let a = j ? h[(j - 1) * nx] + d[j * nx] : d[0]; h[j * nx] = a; for (let i = 1; i < nx; i++) h[j * nx + i] = (a += d[j * nx + i]); } for (let i = 0; i < h.length; i++) h[i] *= .1; return h; }

export async function createEnv({ scene, look, quality }) {
  const IDX = await (await fetch('env/index.json', { cache: 'no-cache' })).json(), TS = IDX.ts;
  const FAR = await load('env/far.bin'); FAR.H = undelta(FAR.h, FAR.meta.nx, FAR.meta.nz); const FX0 = IDX.x0 * TS, FZ0 = IDX.z0 * TS;
  // o filtro que tira prédios do relevo também achata picos agudos: devolve o cume do Corcovado (704 m)
  const CRX = (-43.210487 - IDX.lo0) * IDX.kx, CRZ = -(-22.951916 - IDX.la0) * IDX.ky;
  const cume = (H, nx, nz, x0, z0, st) => { for (let b = 0; b < nz; b++) for (let a = 0; a < nx; a++) { const dx = x0 + a * st - CRX, dz = z0 + b * st - CRZ, d = Math.hypot(dx, dz * .8); if (d < 420) { const h = 704 - Math.max(0, d - st * .75) * (1.05 + .35 * Math.sin(Math.atan2(dz, dx) * 2 + 1)), k = b * nx + a; if (h > H[k]) H[k] = h; } } };
  cume(FAR.H, FAR.meta.nx, FAR.meta.nz, FX0, FZ0, 256);
  const have = new Set(IDX.tiles.map(t => t[0] + ',' + t[1])), data = new Map();
  const geoXZ = (la, lo) => [(lo - IDX.lo0) * IDX.kx, -(la - IDX.la0) * IDX.ky];

  // ---------------------------------------------------------------- dados
  function tile(i, j) { // devolve dado pronto | null (carregando) | undefined (não existe)
    const k = i + ',' + j; if (!have.has(k)) return undefined; const d = data.get(k); if (d) return d.ok ? d : null;
    const o = { ok: false }; data.set(k, o);
    load(`env/t_${i}_${j}.bin`).then(t => {
      Object.assign(o, t); o.H = undelta(t.h, 129, 129); cume(o.H, 129, 129, i * TS, j * TS, 32); o.i = i; o.j = j; const B = o.bk = Array.from({ length: 64 }, () => []);
      for (let n = 0; n < t.bx.length; n++) B[(t.bz[n] >> 13) * 8 + (t.bx[n] >> 13)].push(n); o.ok = true;
    }).catch(e => { console.warn('bloco', k, e); setTimeout(() => data.delete(k), 4000); });
    return null;
  }
  const T_ = v => Math.floor(v / TS);
  let lt = null, li = 1e9, lj = 1e9;
  function rawH(x, z) {
    const i = T_(x), j = T_(z); if (i !== li || j !== lj || !lt) { lt = tile(i, j); li = i; lj = j; }
    let H, u, v, n; if (lt) { H = lt.H; n = 129; u = (x - i * TS) / 32; v = (z - j * TS) / 32; } else { H = FAR.H; n = FAR.meta.nx; u = clamp((x - FX0) / 256, 0, n - 1.01); v = clamp((z - FZ0) / 256, 0, FAR.meta.nz - 1.01); }
    const a = Math.min(u | 0, n - 2), b = v | 0, f = u - a, g = v - b, k = b * n + a; return (H[k] * (1 - f) + H[k + 1] * f) * (1 - g) + (H[k + n] * (1 - f) + H[k + n + 1] * f) * g;
  }
  function classAt(x, z) { const i = T_(x), j = T_(z), t = (i === li && j === lj && lt) ? lt : tile(i, j); if (!t) return 0; return t.c[Math.min(511, ((z - j * TS) / 8) | 0) * 512 + Math.min(511, ((x - i * TS) / 8) | 0)]; }

  // ---------------------------------------------------------------- rota ativa: índice espacial
  let R = null, cells = new Map(); const RC = 64, ck = (a, b) => (a + 8192) * 16384 + b + 8192;
  const N1 = { d: 1e9, y: 0, half: 0, idx: 0, s: 0, lat: 0, dx: 0, dz: 1 }, N2 = { ...N1 }, N3 = { ...N1 }; // aberto, túnel, ponte
  function near(x, z) {
    N1.d = N2.d = N3.d = 1e9; const L = cells.get(ck(Math.floor(x / RC), Math.floor(z / RC))); if (!L) return false; const P = R.pts;
    for (let q = 0; q < L.length; q++) {
      const i = L[q], a = P[i], b = P[i + 1], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-6; let t = ((x - a.x) * dx + (z - a.z) * dz) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - a.x - dx * t, ez = z - a.z - dz * t, d = Math.sqrt(ex * ex + ez * ez), o = a.tun ? N2 : a.br ? N3 : N1;
      if (d < o.d) { const l = Math.sqrt(L2); o.d = d; o.y = a.y + (b.y - a.y) * t; o.half = a.half + (b.half - a.half) * t; o.idx = i; o.s = R.cum[i] + l * t; o.dx = dx / l; o.dz = dz / l; o.lat = ex * -o.dz + ez * o.dx; }
    } return true;
  }
  let tuns = []; const tunEnd = s => { let m = 1e9; for (const t of tuns) if (s > t[0] - 1 && s < t[1] + 1) m = Math.min(m, s - t[0], t[1] - s); return m; };
  const tunIn = s => { const m = tunEnd(s); return m > 1e8 ? 0 : sst(0, 30, m); }; // quanto já se está "dentro": clareia perto das bocas
  let flag = 0; // 1 = sobre túnel, 2 = pista aberta
  function groundH(x, z) {
    let h = rawH(x, z); flag = 0; if (!near(x, z)) return h; let skip = false;
    if (N2.d < N2.half + 34) { const top = N2.y + 8.2, e = N2.d - N2.half - 5; if (e < 0) { h = Math.max(h, top); if (N2.d <= N1.d + .01) { flag = 1; skip = true; } } else h = Math.max(h, top - e * .75); }
    if (N2.d < N2.half + 70 && N2.d < N1.d + 60) { // junto ao emboque o morro nasce do topo da testa de concreto, sem buraco
      const pd = tunEnd(N2.s), cap = N2.y + 8.8 + Math.max(0, pd - 14) * .85 + Math.max(0, N2.d - N2.half - 7) * .55; if (pd < 120 && h > cap) h = cap; }
    if (!skip && N1.d < N1.half + 90) {
      const fl = N1.half + 8.5, yr = N1.y - .14, bl = clamp(Math.abs(h - yr) * 1.5, 9, 70), w = 1 - sst(fl, fl + bl, N1.d); h = lerp(h, yr, w); if (N1.d < N1.half + 6) flag = 2;
    }
    if (N3.d < N3.half + 7 && N3.d < N1.d && !(flag === 1 && N2.d <= N3.d + .01)) { h = Math.min(h, N3.y - 1.9); if (N3.d < N2.d - .01 && N2.d < 60) flag = 2; } // viaduto que entra direto no túnel: abre o morro na boca
    return h;
  }
  function setRoute(r) {
    R = r; cells = new Map(); const P = R.pts, RAD = 112; tuns = [];
    for (let i = 0, a = -1; i < P.length; i++) { if (P[i].tun && a < 0) a = R.cum[i]; if (!P[i].tun && a >= 0) { tuns.push([a, R.cum[i]]); a = -1; } }
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1], x0 = Math.floor((Math.min(a.x, b.x) - RAD) / RC), x1 = Math.floor((Math.max(a.x, b.x) + RAD) / RC), z0 = Math.floor((Math.min(a.z, b.z) - RAD) / RC), z1 = Math.floor((Math.max(a.z, b.z) + RAD) / RC);
      for (let c = x0; c <= x1; c++) for (let d = z0; d <= z1; d++) { const k = ck(c, d); let L = cells.get(k); if (!L) cells.set(k, L = []); L.push(i); }
    }
    for (const L of layers) L.clear(); jobs.length = 0; far.clear();
  }

  // ---------------------------------------------------------------- fila de trabalho (sem travar o quadro)
  const jobs = [];
  function pump(ms) { const t = performance.now(); while (jobs.length && performance.now() - t < ms) { const j = jobs[0]; let r; try { r = j.g.next(); } catch (e) { console.error(e); r = { done: true }; } if (r.done) { jobs.shift(); j.end(r.value); } } }
  // Transição por distância: em vez de um bloco inteiro "brotar", cada objeto se dissolve
  // numa faixa. fd = (entra0, entra1, sai0, sai1) em metros. Faixas iguais em dois materiais
  // se completam pixel a pixel (perto <-> longe), sem buraco nem duplicação.
  const IGN = 'fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))))';
  function fade(m, fd, key, thin) {
    const prev = m.onBeforeCompile; m.userData.fd = fd;
    m.onBeforeCompile = (s, r) => { if (prev) prev.call(m, s, r); s.uniforms.FD = { value: fd };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec4 FD; varying vec2 vFd;').replace('#include <fog_vertex>', `#include <fog_vertex>
      #ifdef USE_INSTANCING
        vec3 fp = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
      #else
        vec3 fp = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #endif
      float fdD = distance(fp.xz, cameraPosition.xz), fdK = ${thin ? 'fract(fp.x * .137 + fp.z * .259) < .5 ? .5 : 1.0' : '1.0'};
      vFd = vec2(FD.y > 0.0 ? smoothstep(FD.x, FD.y, fdD) : 1.0, smoothstep(FD.z * fdK, FD.w * fdK, fdD));
      #ifdef USE_INSTANCING
        if (vFd.x <= 0.0 || vFd.y >= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      #endif`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vFd;').replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n if (vFd.x < 1.0 || vFd.y > 0.0) { float ig = ${IGN}; if (ig < vFd.y || ig >= vFd.x) discard; }`); };
    m.customProgramCacheKey = () => 'rmwfd' + key; return m;
  }
  const V4 = (a, b, c, d) => new THREE.Vector4(a, b, c, d), FDV = { leaf: V4(-2, -1, 200, 255), mid: V4(200, 255, 1, 2), grass: V4(-2, -1, 100, 140), main: V4(-2, -1, 1, 2), ext: V4(-2, -1, 520, 680), pri: V4(-2, -1, 1350, 1650), tank: V4(-2, -1, 380, 480), tall: V4(1, 2, 3, 4), st: V4(-2, -1, 1750, 2100) };
  class Layer {
    constructor(size, rad, make, o = {}) { this.s = size; this.r = rad; this.make = make; this.m = new Map(); this.o = o; this.g = new THREE.Group(); scene.add(this.g); }
    clear() { for (const e of this.m.values()) this.drop(e); this.m.clear(); }
    drop(e) { e.dead = true; if (e.ob) { this.g.remove(e.ob); e.ob.traverse(q => { if (q.geometry && !q.geometry.userData.shared) q.geometry.dispose(); if (q.isInstancedMesh) q.dispose(); if (q.userData.own) { for (const t of q.userData.own) t.dispose(); } }); } }
    update(px, pz, fx, fz) {
      const S = this.s, rad = this.r, c = Math.ceil(rad / S) + 1, ci = Math.floor(px / S), cj = Math.floor(pz / S), want = [];
      for (let a = -c; a <= c; a++) for (let b = -c; b <= c; b++) {
        const i = ci + a, j = cj + b, dx = Math.max(i * S - px, 0, px - (i + 1) * S), dz = Math.max(j * S - pz, 0, pz - (j + 1) * S), d = Math.hypot(dx, dz); if (d > rad) continue;
        const k = i + ',' + j; if (this.m.has(k)) continue; const mx = (i + .5) * S - px, mz = (j + .5) * S - pz; want.push([d - (mx * fx + mz * fz) * .35, k, i, j]);
      }
      want.sort((a, b) => a[0] - b[0]); this.miss = want.length;
      for (const [pr, k, i, j] of want.slice(0, fast ? 60 : 10)) {
        if (this.o.need && !this.o.need(i, j)) continue;
        const e = { i, j, ob: null, dead: false }; this.m.set(k, e); jobs.push({ p: pr + (this.o.bias || 0), g: this.make(i, j, e), end: ob => { e.done = true; if (e.dead || !ob) return; e.ob = ob; this.g.add(ob); ob.updateMatrixWorld(true); ob.traverse(q => { q.matrixAutoUpdate = false; }); } });
      }
      for (const [k, e] of this.m) { const dx = Math.max(e.i * S - px, 0, px - (e.i + 1) * S), dz = Math.max(e.j * S - pz, 0, pz - (e.j + 1) * S); if (Math.hypot(dx, dz) > rad * 1.12 + S * .3) { this.drop(e); this.m.delete(k); } }
    }
  }
  const layers = []; let fast = false;
  const ready = (S) => (i, j) => { const a = T_(i * S + 1), b = T_(j * S + 1); return tile(a, b) !== null; };

  // ---------------------------------------------------------------- terreno
  const terrMats = []; let far;
  function terrainMat(tex, ox, oz, sx, sz) {
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff }); const u = { W: { value: tex }, WX: { value: new THREE.Vector4(ox, oz, sx, sz) }, N: { value: NOISE }, tt: TIME, FT: { value: new THREE.Vector2(1, 0) } }; m.userData.FT = u.FT.value;
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aV; varying float vV; varying vec3 vW; varying vec3 vNw;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vV = aV; vW = (modelMatrix * vec4(position, 1.0)).xyz; vNw = normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vV; varying vec3 vW; varying vec3 vNw; uniform sampler2D W, N; uniform vec2 FT; uniform vec4 WX; uniform float tt; float wat; vec3 watC;\n${SKY_GLSL}`)
        .replace('#include <clipping_planes_fragment>', `#ifdef FADE\n float ig = ${IGN}; if (ig < FT.y || ig >= FT.x) discard;\n#endif`)
        .replace('#include <color_fragment>', `
          vec4 n1 = texture2D(N, vW.xz * .0021), n2 = texture2D(N, vW.xz * .021), n3 = texture2D(N, vW.xz * .17), n4 = texture2D(N, vW.xz * .9);
          float cd = length(vW - cameraPosition), nk = 1.0 - smoothstep(40.0, 260.0, cd), nk2 = 1.0 - smoothstep(12.0, 70.0, cd);
          vec2 rq = mat2(.8,.6,-.6,.8) * vW.xz; float fr = smoothstep(220.0, 1100.0, cd);
          vec2 wu = (vW.xz + (n2.rg - .5) * 15.0 - WX.xy) * WX.zw; vec4 w = texture2D(W, wu);
          float gr = mix(.5, n3.b, nk) * .6 + mix(.5, n4.a, nk2) * .4;
          vec3 grass = mix(vec3(.105,.165,.036), vec3(.235,.225,.085), smoothstep(.35,.72, n1.g * .55 + n2.r * .45)); grass *= .62 + gr * .76;
          float cn = texture2D(N, vW.xz * .034).g * .5 + texture2D(N, vW.xz * .085).b * .5; cn = mix(cn, texture2D(N, rq * .0071).g * .55 + texture2D(N, vW.xz * .0029).b * .45, fr); n2 = mix(n2, texture2D(N, rq * .0043), fr); // longe: escala maior, sem repetição visível
          vec3 tree = mix(vec3(.018,.045,.012), vec3(.075,.135,.030), smoothstep(.30,.72, cn)); tree = mix(tree, vec3(.10,.125,.035), smoothstep(.62,.8, n1.b) * .5); tree *= .72 + n2.b * .55;
          vec3 urb = mix(vec3(.150,.150,.148), vec3(.262,.252,.236), n2.g); urb = mix(urb, grass * 1.1, smoothstep(.44,.56, n2.r * .7 + n3.r * .3) * .85); urb *= .78 + gr * .44;
          vec3 sand = mix(vec3(.60,.50,.335), vec3(.72,.63,.46), n2.g) * (.84 + gr * .32); vec3 rock = mix(vec3(.115,.108,.098), vec3(.26,.245,.22), texture2D(N, vec2(vW.x + vW.z, vW.y * 2.2) * .02).g) * (.7 + n2.b * .6);
          vec3 c = grass; c = mix(c, urb, smoothstep(.30,.70, w.g)); c = mix(c, tree, smoothstep(.34,.60, w.r)); c = mix(c, sand, smoothstep(.28,.62, w.a));
          float st = smoothstep(.70,.56, vNw.y); st *= smoothstep(18.0, 60.0, vW.y) * (1.0 - smoothstep(.4,.8,w.b)); c = mix(c, rock, st * smoothstep(.25,.5, n2.r + st * .35));
          vec3 vg = mix(mix(vec3(.21,.175,.125), grass * 1.1, smoothstep(.34,.58, n2.b * .5 + n3.r * .5)), mix(grass * 1.12, mix(vec3(.25,.246,.238), vec3(.32,.312,.30), n3.g) * (.8 + .4 * gr), smoothstep(.52,.60, n2.b * .6 + n1.r * .4)), smoothstep(.45,.75,w.g)); c = mix(c, vg, vV * (1.0 - smoothstep(.45,.6,w.a)));
          wat = smoothstep(.46, .56, w.b) * (1.0 - vV); watC = vec3(0.0);
          if (wat > .001) { vec2 p = vW.xz; float fd = 1.0 - smoothstep(150.0, 2500.0, cd);
            vec3 a = texture2D(N, p * .013 + tt * vec2(.006,.004)).rgb + texture2D(N, p * .061 - tt * vec2(.011,.017)).gbr - 1.0; vec3 wn = normalize(vec3(a.x * .20 * (.35 + .65 * fd), 1.0, a.y * .20 * (.35 + .65 * fd)));
            vec3 V = normalize(cameraPosition - vW), rf = reflect(-V, wn); rf.y = abs(rf.y) + .015; float F = .025 + .975 * pow(1.0 - max(dot(V, wn), 0.0), 5.0); F = min(F, .62);
            float sea = 1.0 - smoothstep(2.0, 6.0, vW.y); vec3 deep = mix(vec3(.050,.062,.036), vec3(.008,.070,.092), sea); float sh = 1.0 - smoothstep(.56, .97, w.b); deep = mix(deep, vec3(.055,.215,.205), sh * sea * .75);
            watC = mix(deep, skyCol(normalize(rf)), F) + vec3(1.0,.80,.52) * pow(max(dot(normalize(rf), SUND), 0.0), 260.0) * 9.0;
            float fo = smoothstep(.02,.14,w.a); float wv = sin(w.b * 46.0 + tt * .8 + n2.r * 7.0) * .5 + .5; float fm = smoothstep(.66,.95, wv * .72 + n3.b * .45) * smoothstep(.0,.35, sh) * sea * fo; watC = mix(watC, vec3(.86,.88,.86), fm * .85); }
          diffuseColor.rgb = c * (1.0 - wat);`)
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += watC * wat;');
    };
    m.customProgramCacheKey = () => 'rmwterr'; return m;
  }
  const farTex = (() => { const n = FAR.meta.nx - 1, m = FAR.meta.nz - 1, d = new Uint8Array(n * m * 4); for (let i = 0; i < n * m; i++) for (let c = 0; c < 4; c++) d[i * 4 + c] = FAR.w[c * n * m + i]; const t = new THREE.DataTexture(d, n, m, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; t.userData = { n, m }; return t; })();
  const mkFar = () => terrainMat(farTex, FX0, FZ0, 1 / (farTex.userData.n * 256), 1 / (farTex.userData.m * 256)), farMat = mkFar();
  function weightTex(t) {
    const d = new Uint8Array(512 * 512 * 4), M = [[0, 0, 0, 0], [255, 0, 0, 0], [0, 255, 0, 0], [0, 0, 255, 0], [0, 0, 0, 255], [205, 0, 0, 0], [0, 0, 0, 120], [0, 0, 0, 0]];
    for (let i = 0; i < t.c.length; i++) { const m = M[t.c[i]]; d[i * 4] = m[0]; d[i * 4 + 1] = m[1]; d[i * 4 + 2] = m[2]; d[i * 4 + 3] = m[3]; }
    const x = new THREE.DataTexture(d, 512, 512, THREE.RGBAFormat); x.magFilter = THREE.LinearFilter; x.minFilter = THREE.LinearMipmapLinearFilter; x.generateMipmaps = true; x.anisotropy = 4; x.needsUpdate = true; return x;
  }
  function mesh(pos, nrm, av, idx, mat) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3)); g.setAttribute('aV', new THREE.BufferAttribute(new Float32Array(av), 1)); g.setIndex(idx.length && pos.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(idx), 1) : idx); g.computeBoundingSphere(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; return m; }
  function* farTile(i, j) {
    const x0 = i * TS, z0 = j * TS, n = 16, s = 256, pos = [], nrm = [], av = [], idx = [];
    const at = (x, z) => { const a = clamp((x - FX0) / 256, 0, FAR.meta.nx - 1) | 0, b = clamp((z - FZ0) / 256, 0, FAR.meta.nz - 1) | 0; return FAR.H[b * FAR.meta.nx + a]; };
    if (x0 < FX0 - TS * 12 || z0 > FZ0 + (FAR.meta.nz + 200) * 256) return null; const nb = new THREE.Vector3();
    for (let b = -1; b <= n + 1; b++) for (let a = -1; a <= n + 1; a++) { const e = a < 0 || b < 0 || a > n || b > n, ca = clamp(a, 0, n), cb = clamp(b, 0, n), x = x0 + ca * s, z = z0 + cb * s; pos.push(ca * s, at(x, z) - (e ? 60 : 0) - (have.has(i + ',' + j) ? 0 : 0), cb * s); nb.set(at(x - s, z) - at(x + s, z), 2 * s, at(x, z - s) - at(x, z + s)).normalize(); nrm.push(nb.x, nb.y, nb.z); av.push(0); }
    const w = n + 3; for (let b = 0; b < n + 2; b++) for (let a = 0; a < n + 2; a++) { const k = b * w + a; idx.push(k, k + w, k + 1, k + 1, k + w, k + w + 1); }
    const m = mesh(pos, nrm, av, idx, farMat); m.position.set(x0, 0, z0); m.receiveShadow = false; return m;
  }
  function* nearTile(i, j) {
    const t = tile(i, j); if (!t) return null; const x0 = i * TS, z0 = j * TS, tex = weightTex(t), mat = terrainMat(tex, x0, z0, 1 / TS, 1 / TS), G = new THREE.Group(); G.position.set(x0, 0, z0); yield;
    const fine = new Uint8Array(256); let nf = 0; for (const p of R.pts) { for (const ox of [-105, 0, 105]) for (const oz of [-105, 0, 105]) { const a = Math.floor((p.x + ox - x0) / 256), b = Math.floor((p.z + oz - z0) / 256); if (a >= 0 && b >= 0 && a < 16 && b < 16 && !fine[b * 16 + a]) { fine[b * 16 + a] = 1; nf++; } }
      for (const ox of [-44, 44]) for (const oz of [-44, 44]) { const a = Math.floor((p.x + ox - x0) / 256), b = Math.floor((p.z + oz - z0) / 256); if (a >= 0 && b >= 0 && a < 16 && b < 16) fine[b * 16 + a] = 2; } }
    const nv = new THREE.Vector3(), grid = (gx, gz, n, s, pos, nrm, av, idx, fn) => {
      const w = n + 1, H = new Float32Array((n + 3) * (n + 3)), F = new Uint8Array(w * w), DR = new Float32Array(w * w).fill(14), V = new Float32Array(w * w), base = pos.length / 3;
      for (let b = -1; b <= n + 1; b++) for (let a = -1; a <= n + 1; a++) { const x = x0 + gx + a * s, z = z0 + gz + b * s; H[(b + 1) * (n + 3) + a + 1] = fn(x, z); if (a >= 0 && b >= 0 && a <= n && b <= n) { F[b * w + a] = flag; if (fn === groundH && N2.d < N2.half + 6 + s * 1.5) DR[b * w + a] = clamp(H[(b + 1) * (n + 3) + a + 1] - N2.y - 7.2, .2, 14); V[b * w + a] = fn === groundH && N1.d < 1e8 ? 1 - sst(N1.half + 5, N1.half + 15, N1.d) : 0; } }
      for (let b = 0; b <= n; b++) for (let a = 0; a <= n; a++) { const k = (b + 1) * (n + 3) + a + 1; pos.push(gx + a * s, H[k], gz + b * s); nv.set(H[k - 1] - H[k + 1], 2 * s, H[k - n - 3] - H[k + n + 3]).normalize(); nrm.push(nv.x, nv.y, nv.z); av.push(V[b * w + a]); }
      const tri = (a, b, c) => { const f = F[a] | F[b] | F[c]; if (f === 3) return; idx.push(base + a, base + b, base + c); };
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) { const k = b * w + a; tri(k, k + w, k + 1); tri(k + 1, k + w, k + w + 1); }
      // saias nas bordas (curtas sobre túnel: a aba de 14 m descia e tampava a passagem)
      const sk = (ks) => { const st = pos.length / 3; for (const k of ks) { const q = (base + k) * 3; pos.push(pos[q], pos[q + 1] - DR[k], pos[q + 2]); nrm.push(nrm[q], nrm[q + 1], nrm[q + 2]); av.push(0); } for (let m = 0; m < ks.length - 1; m++) { if ((F[ks[m]] | F[ks[m + 1]]) === 3) continue; const a = base + ks[m], b = base + ks[m + 1], c = st + m, d = st + m + 1; idx.push(a, b, c, b, d, c, a, c, b, b, c, d); } };
      const r = [...Array(w).keys()]; sk(r); sk(r.map(q => n * w + q)); sk(r.map(q => q * w)); sk(r.map(q => q * w + n));
    };
    let pos = [], nrm = [], av = [], idx = [];
    // resto do bloco: 32 m até ~900 m da pista, 64 m além; em 4 partes p/ o corte de visão
    const mid = new Uint8Array(256); for (const p of R.pts) { const a = (p.x - x0) / 256, b = (p.z - z0) / 256; if (a < -4 || b < -4 || a > 20 || b > 20) continue; for (let v = Math.max(0, Math.floor(b - 3.5)); v <= Math.min(15, b + 3.5); v++) for (let u = Math.max(0, Math.floor(a - 3.5)); u <= Math.min(15, a + 3.5); u++) mid[v * 16 + u] = 1; }
    for (let q = 0; q < 4; q++) { pos = []; nrm = []; av = []; idx = []; for (let b = 0; b < 8; b++) { for (let a = 0; a < 8; a++) { const u = a + (q & 1) * 8, v = b + (q >> 1) * 8, k = v * 16 + u; if (!fine[k]) grid(u * 256, v * 256, mid[k] ? 8 : 4, mid[k] ? 32 : 64, pos, nrm, av, idx, rawH); } yield; } if (idx.length) G.add(mesh(pos, nrm, av, idx, mat)); yield; }
    // perto da pista: malha de 8 m (16 m na borda); a mais de ~1,3 km troca pela versão leve
    for (let sb = 0; sb < 16; sb++) for (const lod of [0, 1]) {
      pos = []; nrm = []; av = []; idx = []; const ax = (sb & 3) * 4, bz = (sb >> 2) * 4;
      for (let q = 0; q < 16; q++) { const a = ax + (q & 3), b = bz + (q >> 2), f = fine[b * 16 + a]; if (!f) continue; const n = f === 2 ? (lod ? 16 : 32) : (lod ? 8 : 16); grid(a * 256, b * 256, n, 256 / n, pos, nrm, av, idx, groundH); yield; }
      if (!idx.length) continue; const m = mesh(pos, nrm, av, idx, mat); m.castShadow = !lod; m.visible = !lod; m.userData.lod = [lod, x0 + ax * 256 + 512, z0 + bz * 256 + 512]; G.add(m); yield;
    }
    G.userData.own = [tex, mat]; G.userData.mat = mat; return G;
  }

  // ---------------------------------------------------------------- ruas do entorno
  const RW = [13.6, 11, 9, 6.4, 7, 4.6, 8, 2.6, 4.2, 0], streetMat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, side: THREE.DoubleSide });
  streetMat.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); s.uniforms.N = { value: NOISE }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aR; varying vec4 vR; varying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = aR; vW = (modelMatrix * vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vR; varying vec3 vW; uniform sampler2D N;').replace('#include <color_fragment>', `#include <color_fragment>
      if (vR.w > -.5) { float n = texture2D(N, vW.xz * .05).g * .6 + texture2D(N, vW.xz * .7).a * .4; diffuseColor.rgb *= .72 + n * .56; float aa = fwidth(vR.x) + .001, hw = vR.z, L = abs(vR.x);
        vec3 wh = vec3(.62), ye = vec3(.62,.40,.05); if (vR.w < 1.5) { float e = 1.0 - smoothstep(.07, .07 + aa, abs(L - hw + .5)); float ds = step(fract(vR.y / 12.0), .36); float md = (1.0 - smoothstep(.06, .06 + aa, abs(L - hw / 3.0))) * ds; diffuseColor.rgb = mix(diffuseColor.rgb, wh, max(e, md) * .85); }
        else if (vR.w < 2.5) { float m = 1.0 - smoothstep(.06, .06 + aa, abs(L - .14)); diffuseColor.rgb = mix(diffuseColor.rgb, ye, m * .9); }
        else if (vR.w > 7.5) { diffuseColor.rgb = mix(vec3(.17,.15,.13), vec3(.30,.28,.26), n); float tr = step(fract(vR.y / .62), .42) * step(L, 1.3); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.10,.085,.07), tr * .8); float rl = 1.0 - smoothstep(.04, .04 + aa, abs(L - .8)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42,.40,.38), rl); } }`); };
  const concMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); concMat.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); };
  const wireMat = new THREE.LineBasicMaterial({ color: 0x15161a });
  fade(streetMat, FDV.st, 'st'); const concF = fade(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), FDV.st, 'conc'), wireF = fade(wireMat.clone(), FDV.st, 'wire');
  function* streets(i, j) {
    const t = tile(i, j); if (!t) return null; const S = t.s, ox = i * TS + TS / 2, oz = j * TS + TS / 2, pos = [], col = [], nrm = [], aR = [], sp = [], sc = [], sn = [], wires = []; let q = 0, it = 0; const ends = new Map(), ways = [];
    while (q < S.length) { const ty = S[q] & 15, br = S[q] >> 4, n = S[q + 1], p = []; q += 2; for (let k = 0; k < n; k++, q += 2) p.push([S[q] / 4 + ox, S[q + 1] / 4 + oz]); ways.push([ty, br, p]); if (br) for (const e of [p[0], p[n - 1]]) { const k = Math.round(e[0]) + ',' + Math.round(e[1]); ends.set(k, (ends.get(k) || 0) + 1); } } yield;
    const quad = (P, N_, C, a, b, c, d, nx, ny, nz, cr, cg, cb) => { P.push(a[0] - ox, a[1], a[2] - oz, b[0] - ox, b[1], b[2] - oz, c[0] - ox, c[1], c[2] - oz, a[0] - ox, a[1], a[2] - oz, c[0] - ox, c[1], c[2] - oz, d[0] - ox, d[1], d[2] - oz); for (let k = 0; k < 6; k++) { N_.push(nx, ny, nz); C.push(cr, cg, cb); } };
    const cbox = (x, y0, y1, z, w, d, c, ax = 1, az = 0) => { const px = -az, pz = ax, K = [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => [x + ax * a + px * b, z + az * a + pz * b]); for (let k = 0; k < 4; k++) { const a = K[k], b = K[(k + 1) & 3], nx = (a[0] + b[0]) / 2 - x, nz = (a[1] + b[1]) / 2 - z, l = Math.hypot(nx, nz) || 1; quad(sp, sn, sc, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], nx / l, 0, nz / l, ...c); } quad(sp, sn, sc, ...K.map(k => [k[0], y1, k[1]]), 0, 1, 0, ...c); };
    for (const [ty, br, p] of ways) {
      if (ty === 9) { let pv = null; for (const e of p) { const b = ends; void b; const y = rawH(e[0], e[1]), nr = near(e[0], e[1]) && Math.min(N1.d, N3.d) < 14; if (!nr) { // torre treliçada
            const c = [.42, .43, .44], hh = 34; for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) for (let k = 0; k < 4; k++) { const a = 1 - k / 4 * .82, b2 = 1 - (k + 1) / 4 * .82, y0 = y + hh * k / 4, y1 = y + hh * (k + 1) / 4, X = 2.8; quad(sp, sn, sc, [e[0] + sx * X * a - .12, y0, e[1] + sz * X * a], [e[0] + sx * X * a + .12, y0, e[1] + sz * X * a], [e[0] + sx * X * b2 + .12, y1, e[1] + sz * X * b2], [e[0] + sx * X * b2 - .12, y1, e[1] + sz * X * b2], 0, .3, 1, ...c); quad(sp, sn, sc, [e[0] + sx * X * a, y0, e[1] + sz * X * a], [e[0] + sx * X * a + .1, y0 + .1, e[1] + sz * X * a], [e[0] + sz * X * b2, y1, e[1] - sx * X * b2], [e[0] + sz * X * b2 + .1, y1 - .1, e[1] - sx * X * b2], 0, .3, 1, ...c); }
            for (const [h, w] of [[25, 7], [29.5, 5.6], [34, 3]]) cbox(e[0], y + h - .15, y + h + .15, e[1], w, .15, c); }
          if (pv && Math.hypot(e[0] - pv[0], e[1] - pv[2]) < 900) for (const [h, w] of [[24.6, 6.6], [24.6, -6.6], [29, 5.2], [29, -5.2]]) { const dx = e[0] - pv[0], dz = e[1] - pv[2], l = Math.hypot(dx, dz), nx = -dz / l * w, nz = dx / l * w; for (let k = 0; k < 10; k++) for (const u of [k / 10, (k + 1) / 10]) wires.push(pv[0] + dx * u + nx - ox, lerp(pv[1], y, u) + h - Math.sin(Math.PI * u) * l * .035, pv[2] + dz * u + nz - oz); }
          pv = [e[0], y, e[1]]; } continue; }
      if (ty === 7) continue; // passarelas: no corredor
      const W = RW[ty] / 2, pt = []; let s = 0;
      for (let k = 0; k < p.length; k++) { if (k) { const a = p[k - 1], b = p[k], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(l / 12); for (let m = 1; m <= n; m++) pt.push([a[0] + (b[0] - a[0]) * m / n, a[1] + (b[1] - a[1]) * m / n, s + l * m / n]); s += l; } else pt.push([p[0][0], p[0][1], 0]); }
      const ek = e => (ends.get(Math.round(e[0]) + ',' + Math.round(e[1])) || 0) > 1 || Math.abs(Math.abs(e[0] - ox) - TS / 2) < 2 || Math.abs(Math.abs(e[1] - oz) - TS / 2) < 2, c0 = br && ek(p[0]), c1 = br && ek(p[p.length - 1]);
      let pv = null, tone = .085 + hash(p[0][0] | 0, p[0][1] | 0) * .04, C = ty >= 4 && ty !== 8 ? [tone * 1.25, tone * 1.22, tone * 1.18] : [tone, tone, tone * 1.05];
      for (let k = 0; k < pt.length; k++) {
        let [x, z, d] = pt[k]; const a = pt[Math.max(0, k - 1)], b = pt[Math.min(pt.length - 1, k + 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        let g = groundH(x, z), y = g + .16, cut = false, up = 0; if (br) { up = 6.2 * Math.min(1, c0 ? 1 : d / 70, c1 ? 1 : (s - d) / 70); y += up; }
        if (N2.d <= Math.min(N1.d, N3.d) + .01 && N2.d < N2.half + W + 2 && Math.abs(dx * N2.dx + dz * N2.dz) > .8) cut = true; // via paralela em cima do túnel: descia cortando a boca
        const N = N1.d < N3.d ? N1 : N3; if (N.d < 1e8 && !(N2.d < N.d)) { const par = Math.abs(dx * N.dx + dz * N.dz) > .86, e = N.half + W;
          if (par && ty <= 3 && N.d < e + 1.2 && N.d > N.half + W * .35) { const m = (e + 1.25 - N.d) * Math.sign(N.lat || 1); x -= N.dz * m; z += N.dx * m; N.d = e + 1.25; } // pista oposta colada na nossa: afasta em vez de sumir
          if (N.d < e + 1.2) { if (br && !par && N === N1) y = Math.max(y, N.y + 6.6); else if (!br && N === N3 && N.y - g > 4) { /* passa por baixo */ } else cut = true; }
          else if (par && N.d < e + 16) y = lerp(N.y - .02, y, sst(e + 6, e + 16, N.d)); else if (br && !par && N === N1 && N.d < 45) y = Math.max(y, N.y + 6.6 * (1 - sst(e + 2, 45, N.d)) + up * 0); }
        if (N2.d < N2.half + 3 && !br) y = Math.max(y, N2.y + 8.6);
        if (cut) { pv = null; continue; }
        const L = [x + dz * W, y, z - dx * W], Rr = [x - dz * W, y, z + dx * W];
        if (pv) { const [pL, pR, pd, py, px, pz] = pv; pos.push(pL[0] - ox, pL[1], pL[2] - oz, Rr[0] - ox, Rr[1], Rr[2] - oz, pR[0] - ox, pR[1], pR[2] - oz, pL[0] - ox, pL[1], pL[2] - oz, L[0] - ox, L[1], L[2] - oz, Rr[0] - ox, Rr[1], Rr[2] - oz); for (const [u, v] of [[W, pd], [-W, d], [-W, pd], [W, pd], [W, d], [-W, d]]) { aR.push(u, v, W, ty); col.push(...C); nrm.push(0, 1, 0); }
          if (br && y - g > 1.2) { const cc = [.30, .295, .28]; for (const [A, B, n] of [[pL, L, 1], [pR, Rr, -1]]) { quad(sp, sn, sc, [A[0], A[1] + .85, A[2]], [B[0], B[1] + .85, B[2]], [B[0], B[1] - 1.1, B[2]], [A[0], A[1] - 1.1, A[2]], dz * n, 0, -dx * n, ...cc); } quad(sp, sn, sc, [pL[0], pL[1] - 1.05, pL[2]], [pR[0], pR[1] - 1.05, pR[2]], [Rr[0], Rr[1] - 1.05, Rr[2]], [L[0], L[1] - 1.05, L[2]], 0, -1, 0, .2, .2, .19);
            if (Math.floor(d / 30) !== Math.floor(pd / 30) && y - g > 3 && !(Math.min(N1.d - N1.half, N3.d - N3.half) < 2.6)) cbox(x, g - 2, y - 1, z, .55, Math.min(W * .6, 2.6), [.27, .265, .25], dx, dz); } void py; void px; void pz; }
        pv = [L, Rr, d, y, x, z];
      }
      if (++it % 25 === 0) yield;
    }
    const G = new THREE.Group(); G.position.set(ox, 0, oz); const mk = (P, C, N_, m) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N_, 3)); const x = new THREE.Mesh(g, m); G.add(x); return x; };
    if (pos.length) { const m = mk(pos, col, nrm, streetMat); m.geometry.setAttribute('aR', new THREE.Float32BufferAttribute(aR, 4)); m.receiveShadow = true; } if (sp.length) { const m = mk(sp, sc, sn, concF); m.castShadow = m.receiveShadow = true; }
    if (wires.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)); G.add(new THREE.LineSegments(g, wireF)); } return G;
  }


  // ---------------------------------------------------------------- prédios (instanciados, fachadas em texture array)
  const FA = facadeArray(look.renderer), bMat = new THREE.MeshStandardMaterial({ roughness: .9, metalness: 0, envMap: look.env, envMapIntensity: .55 });
  bMat.onBeforeCompile = s => { s.uniforms.A = { value: FA }; s.uniforms.N = { value: NOISE };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aD; attribute vec4 aT; varying vec3 vU; varying vec4 vT; varying vec2 vG;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vT = aT; if (normal.y > .3) { vU = vec3(position.x * aD.x / 6.0, position.z * aD.z / 6.0, aT.y); if (normal.y < .98) vU.xy = vec2(position.x * aD.x, length(vec2(position.z * aD.z, position.y * aD.y))) / 6.0; vG = vec2(9.0, 0.0); }
      else { bool sx = abs(normal.x) > .5; float Ln = sx ? aD.z : aD.x, h = sx ? position.z : position.x; float b = max(1.0, floor(Ln / 3.0 + .5)); float y = position.y * aD.y - aT.w; vU = vec3((h + .5) * b / 4.0, y / 12.2, aT.x); vG = vec2(y / 3.05, y); }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nprecision highp sampler2DArray; uniform sampler2DArray A; uniform sampler2D N; varying vec3 vU; varying vec4 vT; varying vec2 vG; float gl;')
      .replace('#include <color_fragment>', `bool gnd = vG.x >= 0.0 && vG.x < 1.0 && vT.z >= 0.0; float ly = vG.x < 0.0 ? 14.0 : gnd ? vT.z : vU.z; vec2 fu = vU.xy; if (gnd) fu.y = vG.x; vec4 tx = texture(A, vec3(fu, floor(ly + .5))); vec3 tc = pow(tx.rgb, vec3(2.2)); gl = 1.0 - tx.a; 
        float dirt = texture2D(N, vU.xy * vec2(.37, .11) + vT.w).g; diffuseColor.rgb = mix(tc * mix(vec3(1.0), vColor.rgb, 1.0 - gl), tc, step(7.5, vU.z) * step(vU.z, 9.5) * .65) * (.74 + dirt * .42); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.40,.50,.57), gl * step(11.5, ly) * step(ly, 12.5) * .8); if (vG.x < 9.0) diffuseColor.rgb *= .62 + .38 * smoothstep(-.2, 3.2, vG.y);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.92, .10, gl);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gl * .55;'); };
  bMat.customProgramCacheKey = () => 'rmwbld'; const shared = g => { g.userData.shared = true; return g; };
  const boxG = shared((() => { const g = new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0), I = [...g.index.array]; I.splice(18, 6); g.setIndex(I); return g; })()) /* sem a face de baixo */, prismG = shared((() => { const P = [], N = [], U = []; const v = (a, b, c, n) => { for (const q of [a, b, c]) { P.push(...q); N.push(...n); U.push(0, 0); } }, A = [-.5, 0, -.5], B = [.5, 0, -.5], C = [.5, 0, .5], D = [-.5, 0, .5], E = [-.5, 1, 0], F = [.5, 1, 0], n1 = [0, .8, -.6], n2 = [0, .8, .6]; v(A, E, F, n1); v(A, F, B, n1); v(D, C, F, n2); v(D, F, E, n2); v(A, D, E, [-1, 0, 0]); v(B, F, C, [1, 0, 0]); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); return g; })());
  const bVar = (fd, key) => { const m = bMat.clone(); m.onBeforeCompile = bMat.onBeforeCompile; return fade(m, fd, key); }, bF = { main: bVar(FDV.main, 'b'), ext: bVar(FDV.ext, 'b'), pri: bVar(FDV.pri, 'b'), tall: bVar(FDV.tall, 'b') };
  const tankG = shared(new THREE.CylinderGeometry(.62, .52, .95, 9).translate(0, .48, 0)), tankM = fade(new THREE.MeshLambertMaterial({ color: 0x1d5fa8 }), FDV.tank, 'tank');
  const PALW = [0xf2ece0, 0xe9dcc3, 0xe3d3b8, 0xd9d6cf, 0xf0efe9, 0xcdbfa9, 0xd8c0a0], PALH = [0xf3ead8, 0xe8cfa0, 0xd9a88a, 0xb9cdbd, 0xa9c3d6, 0xe6e2da, 0xd7b46a, 0xc98d78, 0xf0efe9, 0xdcd3c4], PALF = [0xffffff, 0xf4e8dc, 0xffffff, 0xd8e6ea, 0xf0d9a8, 0xffffff, 0xe9b7a5, 0xcfe0c8], col = new THREE.Color();
  function* builds(i, j, e, tall) { // tall = horizonte: só prédios altos, blocos de 2 km
    const S = tall ? 2048 : 512, tx = T_(i * S + 1), tz = T_(j * S + 1), t = tile(tx, tz); if (!t) return null; let L;
    if (tall) { L = []; for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) for (const n of t.bk[((j - tz * 2) * 4 + b) * 8 + (i - tx * 2) * 4 + a]) if (t.bh[n] >= 50) L.push(n); } else L = t.bk[(j - tz * 8) * 8 + (i - tx * 8)]; if (!L.length) return null;
    const ox = i * S + S / 2, oz = j * S + S / 2, x0 = tx * TS, z0 = tz * TS, box = [], ext = [], pri = [], tank = []; // ext = sacadas, casas de máquina etc. (só de perto)
    for (let q = 0; q < L.length; q++) {
      const n = L[q], x = x0 + t.bx[n] / 16, z = z0 + t.bz[n] / 16, w = t.bw[n] / 10, d = t.bd[n] / 10, h = t.bh[n] / 2, ty = t.bt[n] === 5 && h < 15 ? 1 : t.bt[n], ya = -t.by[n] / 256 * Math.PI, r = hash(t.bx[n], t.bz[n]), r2 = hash(t.bz[n], t.bx[n], 5), c = Math.cos(ya), s = Math.sin(ya);
      let mn = 1e9, mx = -1e9; for (const [a, b] of [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]]) { const X = a * w, Z = b * d, y = groundH(x + X * c + Z * s, z - X * s + Z * c); mn = Math.min(mn, y); mx = Math.max(mx, y); }
      if (near(x, z) && N1.d < 1e8 && Math.min(N1.d, N3.d) < N1.half + 5) continue; if (classAt(x, z) === 3) continue; const yb = mn - (tall ? 25 : 1.2), bs = lerp(mn, mx, .35) - yb, H = h + bs;
      let wl, rf = L_.slab, gd = -1, tc; if (ty === 0) { wl = L_.tower + ((r * 3) | 0); tc = PALW[(r2 * 7) | 0]; gd = -1; } else if (ty === 1) { wl = L_.apt + ((r * 3) | 0); tc = PALW[(r2 * 7) | 0]; gd = r2 < .5 ? L_.shop : -1; } else if (ty === 2) { wl = L_.house + (r < .5 ? 0 : 1); tc = PALH[(r2 * 10) | 0]; if (r2 > .84) gd = L_.shop; }
      else if (ty === 3) { wl = L_.brick + (r < .62 ? (r < .3 ? 0 : 1) : 2); tc = r < .62 ? 0xffffff : PALF[(r2 * 8) | 0]; rf = r2 < .45 ? L_.slab : L_.eternit; } else if (ty === 4) { wl = L_.shed; tc = [0xe8e8e4, 0xcfd6da, 0xb9c4c9, 0xe0d8c4, 0xa8b6a8][(r2 * 5) | 0]; rf = L_.metal; } else { wl = L_.glass; tc = 0xffffff; gd = L_.shop; }
      const add = (A, X, Y, Z, W, Hh, D, wall, roof, g, base, cc) => A.push([x + X * c + Z * s, Y, z - X * s + Z * c, ya, W, Hh, D, wall, roof, g, base, cc]);
      add(box, 0, yb, 0, w, H, d, wl, rf, gd, bs, tc); if (tall) { if (q % 60 === 59) yield; continue; }
      const top = yb + H; if (ty === 0 && w > 9) { add(ext, 0, top, 0, Math.min(8, w * .4), 3.4, Math.min(7, d * .5), L_.slab, L_.slab, -1, 0, tc); const lx = w >= d; for (const sg of [-1, 1]) for (const u of (Math.max(w, d) > 22 ? [-.27, .27] : [0])) { const bw = Math.max(w, d) * (u ? .30 : .5); if (lx) add(ext, u * w, yb + bs + 3.05, sg * (d / 2 + .55), bw, H - bs - 3.05 - .4, 1.3, L_.balc, L_.slab, -1, 0, tc); else add(ext, sg * (w / 2 + .55), yb + bs + 3.05, u * d, 1.3, H - bs - 3.05 - .4, bw, L_.balc, L_.slab, -1, 0, tc); } }
      else if (ty === 1 && w > 7 && r > .3) add(ext, w * .15, top, 0, 4, 2.6, 3.6, L_.slab, L_.slab, -1, 0, tc);
      else if (ty === 2 && r > .30) { const lx = w >= d, a = lx ? w : d, b = lx ? d : w; pri.push([x, top - .1, z, lx ? ya : ya + Math.PI / 2, a + .9, b * .20 + .35, b + .9, wl, r2 < .8 ? L_.tile : L_.eternit, -1, 0, tc]); }
      else if (ty === 4) { const lx = w >= d; pri.push([x, top - .1, z, lx ? ya : ya + Math.PI / 2, (lx ? w : d) + .5, Math.min(3.2, (lx ? d : w) * .09), (lx ? d : w) + .5, L_.metal, L_.metal, -1, 0, tc]); }
      if ((ty === 3 && r2 > .28) || (ty === 2 && r < .2)) { const X = (r - .5) * w * .5, Z = (r2 - .5) * d * .5; tank.push([x + X * c + Z * s, top, z - X * s + Z * c, r2]); }
      if (ty === 3 && r > .35 && r2 > .5 && w > 4 && d > 4) add(ext, -w * .2, top, d * .15, w * .5, 2.6, d * .6, L_.brick, L_.eternit, -1, 0, 0xffffff);
      if (q % 60 === 59) yield;
    }
    const G = new THREE.Group(), m4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), Sc = new THREE.Vector3(); G.position.set(ox, 0, oz);
    const mk = (A, geo, cls) => { if (!A.length) return; const g = new THREE.BufferGeometry(); for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]); if (geo.index) g.setIndex(geo.index); g.userData.shared = false; const D = new Float32Array(A.length * 3), T = new Float32Array(A.length * 4), m = new THREE.InstancedMesh(g, bF[cls], A.length);
      A.forEach((a, k) => { Q.setFromAxisAngle(Y, a[3]); m4.compose(P.set(a[0] - ox, a[1], a[2] - oz), Q, Sc.set(a[4], a[5], a[6])); m.setMatrixAt(k, m4); m.setColorAt(k, col.set(a[11])); D.set([a[4], a[5], a[6]], k * 3); T.set([a[7], a[8], a[9], a[10]], k * 4); });
      g.setAttribute('aD', new THREE.InstancedBufferAttribute(D, 3)); g.setAttribute('aT', new THREE.InstancedBufferAttribute(T, 4)); m.castShadow = m.receiveShadow = !tall; m.computeBoundingSphere(); m.userData.cls = cls; G.add(m); };
    mk(box, boxG, tall ? 'tall' : 'main'); yield; mk(ext, boxG, 'ext'); yield; mk(pri, prismG, 'pri'); if (tank.length) { const m = new THREE.InstancedMesh(tankG, tankM, tank.length); tank.forEach((a, k) => { m4.compose(P.set(a[0] - ox, a[1], a[2] - oz), Q.identity(), Sc.setScalar(.8 + a[3] * .5)); m.setMatrixAt(k, m4); }); m.computeBoundingSphere(); m.userData.cls = 'tank'; G.add(m); } return G;
  }

  // ---------------------------------------------------------------- vegetação
  const LT = foliageTexture(), leafM = new THREE.MeshLambertMaterial({ map: LT, alphaTest: .42, side: THREE.DoubleSide, vertexColors: true }), impM = new THREE.MeshLambertMaterial({ map: LT, alphaTest: .33, side: THREE.DoubleSide });
  for (const m of [leafM, impM]) { m.onBeforeCompile = s => { s.uniforms.tt = TIME; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float tt;').replace('#include <begin_vertex>', `#include <begin_vertex>\n#ifdef USE_INSTANCING\n vec3 ip = instanceMatrix[3].xyz; transformed.xz += sin(tt * 1.3 + ip.x * .7 + position.y * .6) * .018 * position.y * vec2(.8,.5);\n#endif`)
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n');
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <aomap_fragment>', `#if NUM_DIR_LIGHTS > 0
        float bk = max(dot(normalize(-vViewPosition), directionalLights[0].direction), 0.0); reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 1.08, .45) * directionalLights[0].color * (.035 + .14 * bk * bk);
      #endif
      #include <aomap_fragment>`); }; } // luz atravessando as folhas
  fade(leafM, FDV.leaf, 'leaf');
  { const pv = impM.onBeforeCompile; impM.onBeforeCompile = s => { pv(s); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aK;').replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv.x = (vMapUv.x * .97 + .015 + aK) / 6.0;');
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', 'vec4 sdc = texture2D(map, vMapUv); diffuseColor *= vec4(sdc.rgb / max(sdc.a, .02), sdc.a);'); }; fade(impM, FDV.mid, 'imp', true); }
  function treeGeo(kind) {
    const P = [], N = [], U = [], C = [], rnd = (() => { let s = kind * 97 + 13; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const q = (a, b, c, d, u0, v0, u1, v1, nf, cf) => { for (const [p, u, v] of [[a, u0, v0], [b, u1, v0], [c, u1, v1], [a, u0, v0], [c, u1, v1], [d, u0, v1]]) { P.push(...p); U.push(u, v); N.push(...nf(p)); C.push(...cf(p)); } };
    const trunk = (h, r0, r1, bx = 0, sg = 1, c = [.30, .24, .17]) => { for (let k = 0; k < sg; k++) for (let a = 0; a < 6; a++) { const t0 = k / sg, t1 = (k + 1) / sg, A = a / 6 * 6.283, B = (a + 1) / 6 * 6.283, R0 = lerp(r0, r1, t0), R1 = lerp(r0, r1, t1), X0 = bx * t0 * t0, X1 = bx * t1 * t1; q([X0 + Math.cos(A) * R0, h * t0, Math.sin(A) * R0], [X0 + Math.cos(B) * R0, h * t0, Math.sin(B) * R0], [X1 + Math.cos(B) * R1, h * t1, Math.sin(B) * R1], [X1 + Math.cos(A) * R1, h * t1, Math.sin(A) * R1], .52, .02, .98, .48, () => [Math.cos(A), .1, Math.sin(A)], () => c); } };
    const crown = (cy, rx, ry, n, sz, u) => { for (let k = 0; k < n; k++) { const y = 1 - 2 * (k + .5) / n, a = k * 2.39996 + rnd(), rr = Math.sqrt(1 - y * y), f = .62 + rnd() * .2, c = [Math.cos(a) * rr * rx * f, cy + y * ry * f, Math.sin(a) * rr * rx * f], s = sz * (.8 + rnd() * .5); const ax = new THREE.Vector3(rnd() - .5, rnd() - .5, rnd() - .5).normalize(), nn = new THREE.Vector3(c[0] / rx, (c[1] - cy) / ry, c[2] / rx).add(ax.multiplyScalar(.7)).normalize(), t1 = new THREE.Vector3(0, 1, 0).cross(nn); if (t1.lengthSq() < .01) t1.set(1, 0, 0); t1.normalize(); const t2 = new THREE.Vector3().crossVectors(nn, t1), V = (i, j) => [c[0] + (t1.x * i + t2.x * j) * s, c[1] + (t1.y * i + t2.y * j) * s, c[2] + (t1.z * i + t2.z * j) * s];
        q(V(-1, -1), V(1, -1), V(1, 1), V(-1, 1), u, .52, u + .46, .98, p => { const v = new THREE.Vector3(p[0] / rx, (p[1] - cy) / ry + .25, p[2] / rx).normalize(); return [v.x, v.y, v.z]; }, p => { const e = clamp(.5 + (p[1] - cy) / ry * .42, .22, 1); return [e, e, e]; }); } };
    const fronds = (h, bx, n, len, drop) => { for (let k = 0; k < n; k++) { const a = k / n * 6.283 + rnd() * .4, up = .25 + rnd() * .75, ca = Math.cos(a), sa = Math.sin(a), w = len * .20; let pv = null; for (let m = 0; m <= 3; m++) { const t = m / 3, r = len * t * (1 - .12 * t), y = h + up * len * .55 * t - drop * len * t * t, L = [bx + ca * r - sa * w, y - .05, sa * r + ca * w], Rr = [bx + ca * r + sa * w, y - .05, sa * r - ca * w]; if (pv) q(pv[0], pv[1], Rr, L, .02, .02 + pv[2] * .46, .48, .02 + t * .46, () => [ca * .35, .9, sa * .35], () => [.75 + t * .25, .75 + t * .25, .75 + t * .2]); pv = [L, Rr, t]; } } };
    if (kind === 0) { trunk(2.6, .20, .14); crown(4.6, 2.9, 2.2, 20, 1.55, .02); } else if (kind === 1) { trunk(5.2, .24, .15); crown(8.2, 3.0, 3.6, 24, 1.8, .02); } else if (kind === 2) { trunk(7.2, .19, .12, 1.0, 4, [.36, .31, .25]); fronds(7.2, 1.0, 11, 3.1, 1.05); } else if (kind === 3) { trunk(12, .30, .19, 0, 2, [.46, .44, .40]); trunk(13.4, .15, .15, 0, 1, [.16, .30, .10]); fronds(13.3, 0, 11, 2.9, .85); } else if (kind === 4) { crown(1.0, 1.5, 1.2, 10, .95, .02); } else { trunk(3.0, .18, .12); crown(4.9, 2.7, 1.9, 18, 1.4, .52); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); return shared(g);
  }
  const TG = [0, 1, 2, 3, 4, 5].map(treeGeo), impG = shared((() => { const P = [], N = [], U = []; for (const [a, b] of [[1, 0], [0, 1]]) for (const [x, y] of [[-.5, 0], [.5, 0], [.5, 1], [-.5, 0], [.5, 1], [-.5, 1]]) { P.push(x * a, y, x * b); N.push(x * a * 1.2, .45 + y * .4, x * b * 1.2); U.push((x + .5), y); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); return g; })());
  // pontos de árvore de um bloco, conforme a cobertura real do solo
  // asfalto das outras vias neste bloco (malha de 2 m): nada de capim ou árvore nascendo na pista
  function roadMask(i, j, S) {
    const tx = T_(i * S + 1), tz = T_(j * S + 1), t = tile(tx, tz); if (!t) return () => false; const D = t.s, n = S / 2, M = new Uint8Array(n * n), x0 = i * S, z0 = j * S, ox = tx * TS + TS / 2, oz = tz * TS + TS / 2; let q = 0;
    while (q < D.length) { const ty = D[q] & 15, c = D[q + 1]; q += 2; const W = RW[ty] / 2 + 1; if (ty !== 7 && ty !== 9) for (let k = 1; k < c; k++) { const a = q + k * 2, ax = D[a - 2] / 4 + ox, az = D[a - 1] / 4 + oz, bx = D[a] / 4 + ox, bz = D[a + 1] / 4 + oz;
        if (Math.max(ax, bx) < x0 - 25 || Math.min(ax, bx) > x0 + S + 25 || Math.max(az, bz) < z0 - 25 || Math.min(az, bz) > z0 + S + 25) continue; const l = Math.hypot(bx - ax, bz - az) || 1, m = Math.ceil(l / 3), dx = (bx - ax) / l, dz = (bz - az) / l;
        for (let u = 0; u <= m; u++) { let x = ax + (bx - ax) * u / m, z = az + (bz - az) * u / m; if (x < x0 - 25 || x > x0 + S + 25 || z < z0 - 25 || z > z0 + S + 25) continue;
          near(x, z); const N = N1.d < N3.d ? N1 : N3; if (ty <= 3 && N.d < N.half + RW[ty] / 2 + 1.2 && N.d > N.half + RW[ty] * .175 && Math.abs(dx * N.dx + dz * N.dz) > .86) { const v = (N.half + RW[ty] / 2 + 1.25 - N.d) * Math.sign(N.lat || 1); x -= N.dz * v; z += N.dx * v; } // mesmo desvio usado no desenho da rua
          const r = Math.ceil(W / 2), ci = Math.floor((x - x0) / 2), cj = Math.floor((z - z0) / 2); for (let b = -r; b <= r; b++) for (let a2 = -r; a2 <= r; a2++) { const e = ci + a2, f = cj + b; if (e >= 0 && f >= 0 && e < n && f < n && Math.hypot(e * 2 + 1 + x0 - x, f * 2 + 1 + z0 - z) < W + .7) M[f * n + e] = 1; } } }
      q += c * 2; }
    return (x, z) => M[Math.min(n - 1, Math.max(0, (z - z0) / 2 | 0)) * n + Math.min(n - 1, Math.max(0, (x - x0) / 2 | 0))] === 1;
  }
  function* treePts(i, j, S, sp, out, nearRoad) {
    // malha global: o mesmo ponto existe igual no bloco de perto (3D) e no de longe
    const x0 = i * S, z0 = j * S, rua = roadMask(i, j, S); let it = 0; yield;
    for (let ca = Math.ceil(x0 / sp - .5); (ca + .5) * sp < x0 + S; ca++) { for (let cb = Math.ceil(z0 / sp - .5); (cb + .5) * sp < z0 + S; cb++) {
      const r = hash(ca, cb, 1), r2 = hash(ca, cb, 2), r3 = hash(ca, cb, 3), x = (ca + .5 + (r - .5) * .9) * sp, z = (cb + .5 + (r2 - .5) * .9) * sp, c = classAt(x, z);
      const pr = c === 1 ? .92 : c === 5 ? .95 : c === 2 ? .085 : c === 0 ? .045 : c === 4 ? .02 : 0; if (r3 > pr || rua(x, z)) continue;
      const h = groundH(x, z); if (flag === 2) continue; const dr = Math.min(N1.d - N1.half, N3.d - N3.half); if (dr < (N3.d < N1.d ? 9.5 : 5.5)) continue; if (N2.d < N2.half + 4 && h < N2.y + 7) continue; if (nearRoad && dr > nearRoad && hash(ca, cb, 9) > .45) continue;
      const u = hash(ca, cb, 4), coast = h < 9; let k = c === 5 ? 4 : c === 1 ? (u < .55 ? 1 : u < .88 ? 0 : u < .94 ? 4 : coast ? 2 : 0) : c === 4 ? 2 : (u < .52 ? 0 : u < .74 ? (coast ? 2 : 0) : u < .80 ? 3 : u < .90 ? 5 : 4); out.push([x, h - .15, z, k, .72 + hash(ca, cb, 6) * .7, hash(ca, cb, 7), c]); } if (++it % 6 === 0) yield; }
  }
  const TC = [[.30, .42, .13], [.23, .36, .11], [.38, .44, .16], [.40, .46, .17], [.27, .37, .13], [1, 1, 1]];
  const treeCol = a => { const k = a[3], c = TC[k], v = .75 + a[5] * .6; return k === 5 ? (a[5] < .34 ? col.setRGB(1.0, .72, .06) : a[5] < .7 ? col.setRGB(.85, .30, .52) : col.setRGB(.95, .16, .07)) : col.setRGB(c[0] * v * (1 + (a[4] - 1) * .3), c[1] * v, c[2] * v); };
  // árvore distante = foto do próprio modelo 3D (6 espécies lado a lado)
  const IMP = TG.map(g => { g.computeBoundingBox(); const b = g.boundingBox; return { w: 2 * Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z), y: b.min.y, h: b.max.y - b.min.y }; });
  { const R3 = look.renderer, W = 128, H = 192, rt = new THREE.WebGLRenderTarget(W * 6, H, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }), bs = new THREE.Scene(), bm = new THREE.Mesh(TG[0], new THREE.MeshBasicMaterial({ map: LT, alphaTest: .42, side: THREE.DoubleSide, vertexColors: true, toneMapped: false, fog: false })); bs.add(bm); bm.frustumCulled = false;
    const oc = new THREE.Color(), oa = R3.getClearAlpha(), ac = R3.autoClear; R3.getClearColor(oc); R3.setClearColor(0, 0); R3.autoClear = false; R3.setRenderTarget(rt); R3.clear();
    IMP.forEach((q, k) => { const c = new THREE.OrthographicCamera(-q.w / 2, q.w / 2, q.y + q.h, q.y, -40, 40); bm.geometry = TG[k]; rt.viewport.set(k * W, 0, W, H); rt.scissor.set(k * W, 0, W, H); rt.scissorTest = true; R3.setRenderTarget(rt); R3.render(bs, c); });
    rt.viewport.set(0, 0, W * 6, H); rt.scissorTest = false; R3.setRenderTarget(null); R3.setClearColor(oc, oa); R3.autoClear = ac; impM.map = rt.texture; impM.needsUpdate = true; }
  const TSP = () => 9.2 / Math.sqrt(quality().veg);
  function* vegNear(i, j) {
    const S = 256, L = []; yield* treePts(i, j, S, TSP(), L, 95); if (!L.length) return null; const G = new THREE.Group(), ox = i * S + 128, oz = j * S + 128, m4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), Sc = new THREE.Vector3(); G.position.set(ox, 0, oz);
    for (let k = 0; k < 6; k++) { const A = L.filter(a => a[3] === k); if (!A.length) continue; const m = new THREE.InstancedMesh(TG[k], leafM, A.length); A.forEach((a, n) => { Q.setFromAxisAngle(Y, a[5] * 6.28); m4.compose(P.set(a[0] - ox, a[1], a[2] - oz), Q, Sc.set(a[4], a[4] * (.85 + a[5] * .3), a[4])); m.setMatrixAt(n, m4); m.setColorAt(n, treeCol(a)); }); m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere(); G.add(m); } return G;
  }
  function* vegMid(i, j) {
    const S = 512, L = []; yield* treePts(i, j, S, TSP(), L, 95); if (!L.length) return null; const g = new THREE.BufferGeometry(); for (const k in impG.attributes) g.setAttribute(k, impG.attributes[k]); const K = new Float32Array(L.length);
    const m = new THREE.InstancedMesh(g, impM, L.length), ox = i * S + 256, oz = j * S + 256, m4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), Sc = new THREE.Vector3(); m.position.set(ox, 0, oz);
    L.forEach((a, n) => { const q = IMP[a[3]], sy = a[4] * (.85 + a[5] * .3); K[n] = a[3]; Q.setFromAxisAngle(Y, a[5] * 6.28); m4.compose(P.set(a[0] - ox, a[1] + q.y * sy, a[2] - oz), Q, Sc.set(q.w * a[4], q.h * sy, q.w * a[4])); m.setMatrixAt(n, m4); m.setColorAt(n, treeCol(a)); });
    g.setAttribute('aK', new THREE.InstancedBufferAttribute(K, 1)); m.computeBoundingSphere(); const G = new THREE.Group(); G.add(m); return G;
  }
  // capim e moitas na beira da pista
  const tuftG = shared((() => { const P = [], N = [], U = []; for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI, c = Math.cos(a), s = Math.sin(a); for (const [x, y] of [[-.5, 0], [.5, 0], [.5, 1], [-.5, 0], [.5, 1], [-.5, 1]]) { P.push(x * c, y, x * s); N.push(0, 1, 0); U.push(x + .5, y); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); return g; })());
  const tuftM = new THREE.MeshLambertMaterial({ map: impostorTexture('grass'), alphaTest: .35, side: THREE.DoubleSide }); tuftM.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); }; fade(tuftM, FDV.grass, 'tuft');
  function* grass(i, j) {
    const S = 64, x0 = i * S, z0 = j * S, L = [], rua = roadMask(i, j, S), sp = 1.9 / Math.sqrt(quality().veg); const n = Math.floor(S / sp);
    for (let a = 0; a < n; a++) { for (let b = 0; b < n; b++) { const ca = x0 / sp + a | 0, cb = z0 / sp + b | 0, r = hash(ca, cb, 11), r2 = hash(ca, cb, 12), x = x0 + (a + r) * sp, z = z0 + (b + r2) * sp; near(x, z); const dr = Math.min(N1.d - N1.half); if (dr < 1.7 || dr > 26 || N3.d < N1.d || N2.d < N1.d) continue; const c = classAt(x, z), p = c === 2 ? .16 : c === 3 || c === 4 ? 0 : .62; if (hash(ca, cb, 13) > p || rua(x, z)) continue; L.push([x, groundH(x, z) - .05, z, .45 + r * .75, r2]); } if (a % 6 === 5) yield; }
    if (!L.length) return null; const m = new THREE.InstancedMesh(tuftG, tuftM, L.length), m4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), Sc = new THREE.Vector3(); m.position.set(x0, 0, z0); L.forEach((a, k) => { Q.setFromAxisAngle(Y, a[4] * 3); m4.compose(P.set(a[0] - x0, a[1], a[2] - z0), Q, Sc.set(a[3] * 1.7, a[3], a[3] * 1.7)); m.setMatrixAt(k, m4); m.setColorAt(k, col.setRGB(.17 + a[4] * .17, .235 + a[4] * .09, .085)); }); m.receiveShadow = true; m.computeBoundingSphere(); const G = new THREE.Group(); G.add(m); return G;
  }

  // ---------------------------------------------------------------- camadas
  const q = quality();
  const okT = (i, j) => tile(i, j) !== null, Lnear = new Layer(TS, 4600, nearTile, { need: okT, bias: -4000 }), Lst = new Layer(TS, 2300, streets, { need: okT, bias: -500 });
  const Lb = new Layer(512, 1, builds, { need: ready(512) }), Lk = new Layer(2048, 1, (i, j, e) => builds(i, j, e, true), { need: ready(2048), bias: 900 }), Lv = new Layer(256, 420, vegNear, { need: ready(256), bias: -300 }), Lm = new Layer(512, 1, vegMid, { need: ready(512), bias: 200 }), Lg = new Layer(64, 185, grass, { need: ready(64), bias: -200 });
  far = new Layer(TS, 34000, farTile, { bias: -3000 }); layers.push(Lnear, Lst, Lb, Lv, Lm, Lg, Lk);
  function ranges() { // tudo termina de se dissolver ANTES do limite em que os blocos são montados
    const f = quality().far; Lb.r = 2700 * f; FDV.main.z = Lb.r - 650; FDV.main.w = Lb.r - 280; Lm.r = 1800 * f; FDV.mid.z = Lm.r - 600; FDV.mid.w = Lm.r - 220; Lk.r = 6000 * f; FDV.tall.set(FDV.main.z, FDV.main.w, Lk.r - 1500, Lk.r - 500);
  } ranges();
  { // compila já no carregamento os materiais que só apareceriam andando (evita engasgo na 1ª vez)
    const g = new THREE.BufferGeometry(); for (const [n, c] of [['position', 3], ['normal', 3], ['uv', 2], ['aV', 1]]) g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(3 * c), c)); g.setAttribute('aD', new THREE.InstancedBufferAttribute(new Float32Array(3), 3)); g.setAttribute('aT', new THREE.InstancedBufferAttribute(new Float32Array(4), 4)); g.setAttribute('aK', new THREE.InstancedBufferAttribute(new Float32Array(1), 1)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9), 3));
    const W = new THREE.Group(), ft = mkFar(); ft.defines = { FADE: 1 }; const a = new THREE.Mesh(g, ft); a.receiveShadow = true; W.add(a);
    for (const m of [bMat, bF.main, tankM, leafM, impM, tuftM]) { const q = new THREE.InstancedMesh(g, m, 1); q.setColorAt(0, col.setRGB(1, 1, 1)); q.receiveShadow = true; W.add(q); } W.traverse(o => { o.frustumCulled = false; }); scene.add(W); setTimeout(() => { scene.remove(W); }, 6000);
  }
  const blend = []; // blocos de relevo em fusão longe -> perto
  let ut = 0, upx = 1e9, upz = 1e9;
  function update(px, pz, h, dt, burst) {
    ut -= dt; const fx = Math.sin(h), fz = Math.cos(h);
    fast = !!burst;
    if (ut <= 0 || burst) { ut = .25; for (const L of [far, ...layers]) L.update(px, pz, fx, fz); jobs.sort((a, b) => a.p - b.p); upx = px; upz = pz;
      for (const [k, e] of far.m) if (e.ob) { const n = Lnear.m.get(k); if (!(n && n.ob)) { e.ob.visible = true; continue; } if (n.fd) continue; n.fd = 1; if (burst || !e.ob.visible) { e.ob.visible = false; continue; }
        const A = n.ob.userData.mat, B = mkFar(); A.defines = { FADE: 1 }; B.defines = { FADE: 1 }; A.userData.FT.set(0, 0); B.userData.FT.set(1, 0); A.needsUpdate = true; e.ob.material = B; blend.push({ n, e, A, B, t: 0 }); }
      const D = (e, S) => { const x = Math.abs((e.i + .5) * S - px), z = Math.abs((e.j + .5) * S - pz), h = S / 2; return [Math.hypot(Math.max(0, x - h), Math.max(0, z - h)), Math.hypot(x + h, z + h)]; };
      for (const e of Lv.m.values()) if (e.ob) e.ob.visible = D(e, 256)[0] < 275;
      for (const e of Lm.m.values()) if (e.ob) e.ob.visible = D(e, 512)[1] > 180;
      for (const e of Lk.m.values()) if (e.ob) e.ob.visible = D(e, 2048)[1] > FDV.tall.x - 20;
      for (const e of Lnear.m.values()) if (e.ob) for (const c of e.ob.children) { const l = c.userData.lod; if (l) c.visible = (Math.hypot(l[1] - px, l[2] - pz) > 1500) === !!l[0]; }
      for (const e of Lb.m.values()) if (e.ob) { const [d0, d1] = D(e, 512); for (const c of e.ob.children) { const k = c.userData.cls, v = FDV[k]; c.visible = d0 < v.w + 20; if (k !== 'tank') c.material = d1 < v.z - 40 ? bMat : bF[k]; } } }
    for (let q = blend.length - 1; q >= 0; q--) { const b = blend[q]; b.t += dt / 1.6; const v = Math.min(1, b.t); b.A.userData.FT.x = v; b.B.userData.FT.y = v; if (v >= 1 || b.n.dead || b.e.dead) { delete b.A.defines.FADE; b.A.needsUpdate = true; if (!b.e.dead) { b.e.ob.material = farMat; b.e.ob.visible = b.n.dead; } b.B.dispose(); blend.splice(q, 1); } }
    pump(burst || 3.2);
  }
  { // Cristo Redentor (Corcovado, 38 m com o pedestal), virado para a entrada da baía
    const [cx, cz] = geoXZ(-22.951916, -43.210487), G = new THREE.Group(), M = new THREE.MeshLambertMaterial({ color: 0xd9d5c8 }), R2 = new THREE.MeshLambertMaterial({ color: 0x4b4a40 });
    const cy = (r0, r1, h, y, m = M, x = 0, rz = 0) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, h, 10), m); o.position.set(x, y, 0); o.rotation.z = rz; G.add(o); return o; };
    cy(15, 9, 14, -5, R2); cy(4.6, 4.2, 8, 4); cy(3.4, 2.5, 13, 14.5).scale.z = .8; cy(2.6, 3.0, 9, 25.5).scale.z = .75; cy(1.0, 1.0, 1.5, 30.6);
    for (const sg of [-1, 1]) cy(1.75, .75, 12.6, 28.1, M, sg * 7.8, -sg * Math.PI / 2).scale.z = .8;
    const hd = new THREE.Mesh(new THREE.SphereGeometry(1.75, 12, 10), M); hd.scale.y = 1.25; hd.position.y = 32.8; G.add(hd); G.position.set(cx, 714, cz); G.scale.setScalar(1.25); G.rotation.y = Math.PI * .5; scene.add(G); G.updateMatrixWorld(true); G.traverse(o => { o.matrixAutoUpdate = false; });
  }
  function applyQuality() { const Q = quality(); void Q; ranges(); for (const L of [Lv, Lm, Lg]) L.clear(); }
  return { update, setRoute, tunIn, groundH, rawH, classAt, tile, near, N1, N2, N3, geoXZ, applyQuality, FAR, IDX, T_, TS, jobs, layers, have, get pending() { return jobs.length; }, bMat, concMat, wireMat,
    // pronto = TUDO que se enxerga a partir daqui já foi montado
    get falta() { let n = jobs.length; for (const L of [far, ...layers]) n += L.miss || 0; return n; }, FDV,
    // solto: algum bloco distante não baixou; não segura a largada por isso
    ready(px, pz, solto) { if (Math.hypot(upx - px, upz - pz) >= 8) return false; if (this.falta === 0) return true;
      const t = tile(T_(px), T_(pz)), n = Lnear.m.get(T_(px) + ',' + T_(pz)); return !!solto && t !== null && jobs.length < 14 && (t === undefined || !!(n && n.ob)); } };
}
