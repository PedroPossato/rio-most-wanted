// Luz, céu, neblina atmosférica, sombras e pós-processamento.
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

// sol de fim de tarde, a noroeste (hemisfério sul)
export const SUN = new THREE.Vector3(-0.58, 0.50, -0.64).normalize();
const v3 = v => `vec3(${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)})`;
export const SKY_GLSL = /* glsl */`
#ifndef RMW_SKY
#define RMW_SKY
const vec3 SUND = ${v3(SUN)};
vec3 skyCol(vec3 d){
  float h = max(d.y, 0.0), mu = max(dot(d, SUND), 0.0);
  vec3 zen = vec3(.075,.205,.50), mid = vec3(.24,.42,.68), hor = vec3(.66,.70,.70);
  vec3 c = mix(hor, mid, 1.0 - exp(-h * 7.0)); c = mix(c, zen, 1.0 - exp(-h * 1.9));
  float az = max(dot(normalize(d.xz + 1e-5), normalize(SUND.xz)), 0.0);
  c += vec3(.62,.34,.12) * pow(az, 3.0) * exp(-h * 5.5) * .55;
  c += vec3(1.0,.72,.42) * (pow(mu, 8.0) * .16 + pow(mu, 90.0) * .40);
  return c;
}
#endif
`;
// neblina com perspectiva aérea: a cor vem do próprio céu naquela direção
THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG\n varying vec3 vFogDir;\n#endif`;
THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG\n vFogDir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif`;
THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG\n uniform vec3 fogColor; varying vec3 vFogDir; uniform float fogDensity;\n${SKY_GLSL}\n#endif`;
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  float fogD = length(vFogDir); vec3 fogN = vFogDir / max(fogD, 1e-3);
  float fogH = clamp(1.0 - fogN.y * 2.2, .30, 1.0);
  float fogF = 1.0 - exp(-fogD * fogDensity * fogH); fogF *= .965;
  vec3 fogC = skyCol(normalize(vec3(fogN.x, max(fogN.y, .02), fogN.z)));
  fogC = mix(fogC * vec3(.80,.92,1.10), fogC, smoothstep(.0, .75, fogF));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogC * fogColor, fogF);
#endif`;

export function noiseTexture(size = 256, seed = 3) { // ruído fractal ladrilhável RGBA
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, d = new Uint8Array(size * size * 4);
  for (let ch = 0; ch < 4; ch++) {
    const acc = new Float32Array(size * size); let amp = 1, tot = 0;
    for (let f = [4, 8, 16, 32][ch]; f <= size / 2; f *= 2) {
      const g = new Float32Array(f * f); for (let i = 0; i < g.length; i++) g[i] = rnd();
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const u = x / size * f, v = y / size * f, i = u | 0, j = v | 0; let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
        const i1 = (i + 1) % f, j1 = (j + 1) % f; acc[y * size + x] += amp * ((g[j * f + i] * (1 - a) + g[j * f + i1] * a) * (1 - b) + (g[j1 * f + i] * (1 - a) + g[j1 * f + i1] * a) * b);
      } tot += amp; amp *= .55;
    }
    let mn = 9, mx = -9; for (const q of acc) { mn = Math.min(mn, q); mx = Math.max(mx, q); }
    for (let i = 0; i < acc.length; i++) d[i * 4 + ch] = (acc[i] - mn) / (mx - mn) * 255;
  }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
export const NOISE = noiseTexture();
export const TIME = { value: 0 }, TUN = { value: 0 }; // TUN: 0 = olho no dia lá fora, 1 = dentro do túnel

export const QUALITY = [
  { n: 'BAIXA', d: 'computador fraco · sem sombras nem efeitos', pr: .8, sh: 0, msaa: 0, post: false, veg: .35, far: .55 },
  { n: 'MÉDIA', d: 'sombras e efeitos · boa para vídeo integrado', pr: 1, sh: 1536, msaa: 0, post: true, veg: .7, far: .85 },
  { n: 'ALTA', d: 'tudo ligado · pede placa de vídeo dedicada', pr: 1.5, sh: 2048, msaa: 4, post: true, veg: 1, far: 1 },
];

export function createLook(canvas, scene, camera, qIdx) {
  let Q = QUALITY[qIdx];
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.info.autoReset = false;
  camera.near = .4; camera.far = 60000;
  scene.fog = new THREE.FogExp2(0xffffff, 1 / 9500); scene.background = null;

  // ---- céu
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { t: TIME, N: { value: NOISE }, k: { value: 1 }, disc: { value: 1 } },
    vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position * 100.0, 1.0); gl_Position = vec4(p.xy, p.w * .999999, p.w); }',
    fragmentShader: `varying vec3 d; uniform float t, k, disc; uniform sampler2D N; ${SKY_GLSL}
    float cl(vec2 p){ return texture2D(N, p).r * .52 + texture2D(N, p * 2.7 + .3).g * .30 + texture2D(N, p * 7.1).b * .18; }
    void main(){ vec3 n = normalize(d); vec3 c = skyCol(n);
      if (n.y > .005) {
        vec2 p = n.xz / (n.y + .09); vec2 q = p * .055 + vec2(t * .0006, t * .0002);
        float a = cl(q), b = cl(q + SUND.xz * .012); float cov = smoothstep(.50, .74, a) * smoothstep(.0, .12, n.y);
        float lit = clamp(.62 + (a - b) * 5.0, .25, 1.15); float mu = max(dot(n, SUND), 0.0);
        vec3 cc = mix(vec3(.46,.50,.58), vec3(1.16,1.05,.92), lit) + vec3(1.0,.7,.4) * pow(mu, 12.0) * .5;
        c = mix(c, cc, cov * .88);
        float ci = smoothstep(.52, .86, texture2D(N, p * vec2(.016, .06) + .5).r) * smoothstep(.06, .3, n.y) * .30; c = mix(c, vec3(1.0,.98,.95), ci * (1.0 - cov));
      }
      float s = dot(n, SUND); c += vec3(1.0,.86,.62) * smoothstep(.99955, .99985, s) * 26.0 * disc;
      gl_FragColor = vec4(c * k, 1.0); }`,
  });
  const sky = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), skyMat); sky.frustumCulled = false; sky.renderOrder = 1000; scene.add(sky);

  // ---- mapa de ambiente (reflexos) gerado do céu + chão
  const pm = new THREE.PMREMGenerator(renderer), es = new THREE.Scene(), em = skyMat.clone(); em.uniforms = { t: TIME, N: { value: NOISE }, k: { value: .95 }, disc: { value: .25 } };
  const e1 = new THREE.Mesh(sky.geometry, em); e1.frustumCulled = false; es.add(e1);
  const gd = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, .8, 40, 1, true), new THREE.MeshBasicMaterial({ color: 0x3f4a3c, side: THREE.BackSide })); gd.position.y = .1; es.add(gd);
  const gf = new THREE.Mesh(new THREE.CircleGeometry(12, 32), new THREE.MeshBasicMaterial({ color: 0x4a4844 })); gf.rotation.x = -Math.PI / 2; gf.position.y = -.4; es.add(gf);
  const env = pm.fromScene(es, .02, .1, 100).texture;

  // ---- luzes
  const hemi = new THREE.HemisphereLight(0xccd8e6, 0x827860, 1.8); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffdcae, 3.9); sun.castShadow = true; scene.add(sun, sun.target);
  const SR = 95; const sc = sun.shadow.camera; sc.left = -SR; sc.right = SR; sc.top = SR; sc.bottom = -SR; sc.near = 1; sc.far = 620; sun.shadow.bias = -.0004; sun.shadow.normalBias = .06;
  const rgt = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN).normalize(), upv = new THREE.Vector3().crossVectors(SUN, rgt), tmp = new THREE.Vector3();
  let tunK = 0;
  function lights(px, py, pz, h, inTun, dt) {
    tunK += (+inTun - tunK) * Math.min(1, 8 * dt); TUN.value = tunK; const o = 1 - tunK;
    // com sombras, o próprio túnel tapa o sol: lá fora continua dia. Sem sombras (BAIXA), apaga o sol aos poucos
    sun.intensity = 3.9 * (1 - tunK * (Q.sh ? .15 : .8)); hemi.intensity = 1.83 - (Q.sh ? .9 : 1.2) * tunK; scene.fog.color.setScalar(1 - .2 * tunK);
    const f = 62; tmp.set(px + Math.sin(h) * f, py, pz + Math.cos(h) * f);
    const tx = 2 * SR / (Q.sh || 1024), a = Math.round(tmp.dot(rgt) / tx) * tx, b = Math.round(tmp.dot(upv) / tx) * tx, c = tmp.dot(SUN); // sem cintilar
    tmp.set(0, 0, 0).addScaledVector(rgt, a).addScaledVector(upv, b).addScaledVector(SUN, c); sun.target.position.copy(tmp); sun.position.copy(tmp).addScaledVector(SUN, 340);
    return o;
  }

  // ---- pós: bloom + ACES + cor + vinheta + desfoque radial de velocidade
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; const qs = new THREE.Scene(); qs.add(quad); const qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const VS = 'varying vec2 uv_; void main(){ uv_ = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const M = (fs, u) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: 'varying vec2 uv_;\n' + fs, uniforms: u, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
  const mBright = M(`uniform sampler2D t; uniform vec2 px; void main(){ vec3 c = vec3(0.0); for (int i=0;i<4;i++){ vec2 o = vec2(i==0||i==2?-1.:1., i<2?-1.:1.); c += min(texture2D(t, uv_ + o * px).rgb, vec3(14.0)); } c *= .25; float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(1.15, 2.6, l), 1.0); }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
  const mBlur = M(`uniform sampler2D t; uniform vec2 d; void main(){ vec3 c = texture2D(t, uv_).rgb * .1964; c += (texture2D(t, uv_ + d*1.411).rgb + texture2D(t, uv_ - d*1.411).rgb) * .2969; c += (texture2D(t, uv_ + d*3.294).rgb + texture2D(t, uv_ - d*3.294).rgb) * .0945; c += (texture2D(t, uv_ + d*5.176).rgb + texture2D(t, uv_ - d*5.176).rgb) * .0104; gl_FragColor = vec4(c, 1.0); }`, { t: { value: null }, d: { value: new THREE.Vector2() } });
  const mFinal = M(`uniform sampler2D t, b1, b2; uniform float spd, ex, asp, time, post, fx; uniform vec2 px;
    float lm(vec3 c){ c = c / (1.0 + c); return dot(c, vec3(.299,.587,.114)); }
    vec3 fxaa(vec2 u){ vec3 m = texture2D(t,u).rgb; float a = lm(texture2D(t,u+vec2(-1.,-1.)*px).rgb), b = lm(texture2D(t,u+vec2(1.,-1.)*px).rgb), c = lm(texture2D(t,u+vec2(-1.,1.)*px).rgb), d = lm(texture2D(t,u+px).rgb), e = lm(m); float mn = min(e,min(min(a,b),min(c,d))), mx = max(e,max(max(a,b),max(c,d))); if (mx - mn < .035) return m; vec2 q = vec2(-((a+b)-(c+d)), (a+c)-(b+d)); q = clamp(q / (min(abs(q.x),abs(q.y)) + max((a+b+c+d)*.03,.008)), -6.0, 6.0) * px; vec3 A = .5*(texture2D(t,u+q*(1./3.-.5)).rgb + texture2D(t,u+q*(2./3.-.5)).rgb), B = A*.5 + .25*(texture2D(t,u-q*.5).rgb + texture2D(t,u+q*.5).rgb); float l = lm(B); return (l < mn || l > mx) ? A : B; }
    vec3 aces(vec3 x){ x *= .72; return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14), 0.0, 1.0); }
    void main(){ vec2 c = uv_ - vec2(.5,.46); float r2 = dot(c * vec2(asp, 1.0), c * vec2(asp, 1.0)); vec3 col;
      if (spd > .01) { col = vec3(0.0); float w = spd * smoothstep(.03, .55, r2) * .085; for (int i=0;i<8;i++) col += texture2D(t, uv_ - c * w * (float(i)/7.0)).rgb; col /= 8.0; } else col = fx > .5 ? fxaa(uv_) : texture2D(t, uv_).rgb;
      col += (texture2D(b1, uv_).rgb * .34 + texture2D(b2, uv_).rgb * .42) * post; col = aces(col * ex);
      col = pow(col, vec3(1.0/2.2)); float l = dot(col, vec3(.299,.587,.114));
      col = mix(vec3(l), col, 1.10); col = mix(col, col*col*(3.0-2.0*col), .30);
      col *= mix(vec3(.965,.985,1.03), vec3(1.045,1.005,.925), smoothstep(.08,.75,l));       // sombras frias, luzes quentes
      col *= 1.0 - .34 * smoothstep(.16, .85, r2);
      col += (fract(sin(dot(gl_FragCoord.xy + time, vec2(12.9898,78.233))) * 43758.5453) - .5) / 160.0; gl_FragColor = vec4(col, 1.0); }`,
    { t: { value: null }, b1: { value: null }, b2: { value: null }, spd: { value: 0 }, ex: { value: 1 }, asp: { value: 1 }, time: { value: 0 }, post: { value: 1 }, fx: { value: 0 }, px: { value: new THREE.Vector2() } });
  let rt, a1, a2, c1, c2, dyn = 1; const F = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
  function resize() {
    const pr = Math.min(devicePixelRatio || 1, 1.5) * (Q.pr > 1 ? 1 : Q.pr) * dyn; renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight);
    const w = Math.max(2, Math.floor(innerWidth * pr)), h = Math.max(2, Math.floor(innerHeight * pr)); for (const q of [rt, a1, a2, c1, c2]) if (q) q.dispose();
    rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: Q.msaa, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    [a1, a2] = [0, 1].map(() => new THREE.WebGLRenderTarget(w >> 2, h >> 2, F)); [c1, c2] = [0, 1].map(() => new THREE.WebGLRenderTarget(w >> 4, h >> 4, F));
    mFinal.uniforms.asp.value = w / h; mFinal.uniforms.px.value.set(1 / w, 1 / h); mFinal.uniforms.fx.value = Q.msaa ? 0 : 1; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  }
  function pass(m, to) { quad.material = m; renderer.setRenderTarget(to); renderer.render(qs, qc); }
  function setQuality(i) {
    Q = QUALITY[i]; sun.castShadow = Q.sh > 0; if (Q.sh) { sun.shadow.mapSize.set(Q.sh, Q.sh); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } } dyn = 1; resize();
  }
  setQuality(qIdx);
  // resolução dinâmica pelo tempo REAL de GPU (o intervalo entre quadros engana
  // quando a tela/aba é limitada a 30 Hz)
  const gl = renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); let q = null, qn = 0, gms = 0, calm = 0, frame = 0;
  let lastA = 0, itv = 16.7;
  function adapt() {
    const na = performance.now(); if (na - lastA < 200) itv = itv * .95 + (na - lastA) * .05; lastA = na; // quadros realmente perdidos?
    if (!ext) return; if (q && !q.live && gl.getQueryParameter(q.o, gl.QUERY_RESULT_AVAILABLE)) { if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) { const m = gl.getQueryParameter(q.o, gl.QUERY_RESULT) / 1e6; gms = gms ? gms * .8 + m * .2 : m; qn++; } gl.deleteQuery(q.o); q = null; }
    if (qn < 14 || document.hidden) return; const old = dyn; qn = 0;
    if (gms > 15.5 && itv > 19) { dyn = Math.max(.72, dyn * Math.max(.82, Math.sqrt(14 / gms))); calm = 0; } else if (gms < 10.5 && dyn < 1 && ++calm > 5) { dyn = Math.min(1, dyn * 1.07); calm = 0; }
    if (Math.abs(old - dyn) > .015) { resize(); gms = 0; }
  }
  function render(dt, spd) {
    const tq = ext && !q && ++frame % 6 === 0; if (tq) { q = { o: gl.createQuery(), live: true }; gl.beginQuery(ext.TIME_ELAPSED_EXT, q.o); }
    TIME.value += dt; renderer.info.reset(); renderer.setRenderTarget(rt); renderer.render(scene, camera);
    if (Q.post) {
      mBright.uniforms.t.value = rt.texture; mBright.uniforms.px.value.set(1 / rt.width, 1 / rt.height); pass(mBright, a1);
      const bl = (s, x, dx, dy) => { mBlur.uniforms.t.value = s.texture; mBlur.uniforms.d.value.set(dx / s.width, dy / s.height); pass(mBlur, x); };
      bl(a1, a2, 1, 0); bl(a2, a1, 0, 1); bl(a1, c1, 1, 0); bl(c1, c2, 0, 1); bl(c2, c1, 1.6, 0); bl(c1, c2, 0, 1.6);
    }
    const u = mFinal.uniforms; u.post.value = Q.post ? 1 : 0; u.t.value = rt.texture; u.b1.value = a1.texture; u.b2.value = c2.texture; u.spd.value = Q.post ? spd : 0; u.ex.value = 1 + tunK * .55; u.time.value = TIME.value % 10; pass(mFinal, null); if (tq) { gl.endQuery(ext.TIME_ELAPSED_EXT); q.live = false; }
  }
  return { renderer, env, sun, hemi, sky, lights, render, resize, setQuality, adapt, get q() { return Q; }, get dyn() { return dyn; }, get gpuMs() { return gms; }, get tunK() { return tunK; } };
}

// GPU integrada começa em MÉDIA; dedicada em ALTA
export function defaultQuality() {
  try { const g = document.createElement('canvas').getContext('webgl2'), e = g.getExtension('WEBGL_debug_renderer_info'), n = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; g.getExtension('WEBGL_lose_context').loseContext();
    if (/swiftshader|basic render|llvmpipe/i.test(n)) return 0; return /NVIDIA|GeForce|RTX|GTX|Radeon (RX|Pro)|Arc\(TM\) A|Apple M/i.test(n) ? 2 : 1; } catch (e) { return 1; }
}
