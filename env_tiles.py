"""Blocos de 4096 m do ambiente -> env/t_<i>_<j>.bin (gzip) + env/far.bin + env/index.json."""
from concurrent.futures import ThreadPoolExecutor
import json, glob, gzip, struct, os, numpy as np, cv2, time, sys
from env_common import *
from scipy.spatial import cKDTree
t0 = time.time(); rng = np.random.default_rng(7)
dsm = np.load('raw_env/dsm.npy', mmap_mode='r'); dtm = np.load('raw_env/dtm.npy'); wc = np.load('raw_env/wc8.npy', mmap_mode='r')
Q = np.concatenate([dens(R['pts'], 8) for R in D['routes']]); key = np.unique((Q[:, :2] // 4).astype(int), axis=0, return_index=True)[1]; Q = Q[key]
TR = cKDTree(Q[:, :2]); print('rota', len(Q))
ij = set()
for ox in range(-1400, 1401, 700):
    for oz in range(-1400, 1401, 700):
        for a in np.unique(np.floor((Q[:, :2] + [ox, oz]) / TS).astype(int), axis=0): ij.add((int(a[0]), int(a[1])))
print('blocos', len(ij))
# ---------------------------------------------------------------- OSM
el = {}
for f in glob.glob('raw_env/osm/*.json'):
    for e in json.load(open(f, encoding='utf8'))['elements']: el[(e['type'], e['id'])] = e
def xy(e): return np.array([((p['lon']-LO0)*KX, -(p['lat']-LA0)*KY) for p in e['geometry']])
FAV = [(-22.9885,-43.2480,480),(-22.9955,-43.2330,250),(-22.9730,-43.3335,650),(-22.9865,-43.3230,350),(-22.8570,-43.2440,900),(-22.8780,-43.2450,450),(-22.8880,-43.2570,450),
       (-22.8610,-43.2680,900),(-22.9480,-43.3625,500),(-22.9600,-43.3450,300),(-22.8620,-43.2530,400),(-22.8400,-43.2480,350),(-22.9120,-43.3180,350),(-22.8060,-43.3690,600),
       (-22.8730,-43.4800,500),(-22.8540,-43.4980,450),(-22.9250,-43.2560,300),(-22.9200,-43.2090,350),(-22.8980,-43.2920,250),(-22.8330,-43.3500,400),(-23.0060,-43.4370,250)]
FAV = np.array([((b-LO0)*KX, -(a-LA0)*KY, r) for a, b, r in FAV])
irr = [xy(e).astype(np.float32) for e in el.values() if 'geometry' in e and e.get('tags', {}).get('residential') in ('irregular_settlement', 'slum', 'favela', 'informal')]
print('osm', len(el), 'favelas osm', len(irr))
# ---------------------------------------------------------------- predios
B = np.concatenate([np.load(f)['b'] for f in glob.glob('raw_env/ms/*.npz')])
LV = np.zeros(len(B)); KD = np.array([''] * len(B), dtype=object); TB = cKDTree(B[:, :2]); extra = []; exl = []; exk = []
for e in el.values():
    t = e.get('tags', {})
    if 'building' not in t or 'geometry' not in e or t['building'] in ('roof', 'no', 'construction'): continue
    try: lv = float(t.get('building:levels') or float(t.get('height', '0').replace('m', '')) / 3.1)
    except ValueError: lv = 0
    g = xy(e); o = g[0].copy(); q = (g - o).astype(np.float32); A = abs(cv2.contourArea(q))
    if A < 25: continue
    (cx, cy), (w, h), an = cv2.minAreaRect(q); c = o + [cx, cy]
    near = [i for i in TB.query_ball_point(c, max(w, h) / 2 + 4) if cv2.pointPolygonTest(q, tuple((B[i, :2] - o).astype(float)), False) >= 0]
    kind = t['building'] if t['building'] != 'yes' else ('retail' if 'shop' in t else '')
    if near:
        LV[near] = lv; KD[near] = kind
    elif min(w, h) > 3: extra.append((c[0], c[1], w, h, math.radians(an), A, TR.query(c)[0])); exl.append(lv); exk.append(kind)
if extra: B = np.concatenate([B, np.array(extra)]); LV = np.concatenate([LV, exl]); KD = np.concatenate([KD, np.array(exk, dtype=object)])
d, idx = TR.query(B[:, :2]); half = Q[idx, 3]; w, h, A = B[:, 2], B[:, 3], B[:, 5]
fill = np.clip(A / np.maximum(w * h, 1), .35, 1); sh = np.where(fill < .8, np.sqrt(fill / .9), 1); w = w * sh; h = h * sh
ok = d > half + 2.5 + np.minimum(w, h) / 2
R_ = np.hypot(w, h) / 2; cand = np.where(ok & (d < half + 3 + R_))[0]      # testa a borda
for i in cand:
    c, s = math.cos(B[i, 4]), math.sin(B[i, 4]); u = np.linspace(-.5, .5, 7)
    p = np.array([(a * w[i], b * h[i]) for a in u for b in (-.5, 0, .5)] + [(a * w[i], b * h[i]) for a in (-.5, .5) for b in u])
    pp = np.stack([B[i, 0] + p[:, 0]*c - p[:, 1]*s, B[i, 1] + p[:, 0]*s + p[:, 1]*c], 1); dd, ii = TR.query(pp)
    if (dd < Q[ii, 3] + 2.5).any(): ok[i] = False
r = rng.random(len(B)); ok &= (d < 340) | (A > 380) | ((d < 700) & (r < .45)) | (r < .16)
nb = np.array([len(v) for v in TB.query_ball_point(B[:, :2], 45)]) if len(B) < 9e5 else None
loc = np.median(np.stack([A[np.minimum(j, len(A)-1)] for j in TB.query(B[:, :2], k=9)[1].T], 1), 1)
fav = np.zeros(len(B), bool)
for fx, fz, fr in FAV: fav |= np.hypot(B[:, 0]-fx, B[:, 1]-fz) < fr
for g in irr:
    m = (np.abs(B[:, 0]-g[:, 0].mean()) < 1500) & (np.abs(B[:, 1]-g[:, 1].mean()) < 1500)
    for i in np.where(m)[0]: fav[i] |= cv2.pointPolygonTest(g, (float(B[i, 0]), float(B[i, 1])), False) >= 0
slope = np.hypot(bil(dtm, B[:, 0]+30, B[:, 1]) - bil(dtm, B[:, 0]-30, B[:, 1]), bil(dtm, B[:, 0], B[:, 1]+30) - bil(dtm, B[:, 0], B[:, 1]-30)) / 60
rio = B[:, 0] > -26000
fav |= rio & (A < 110) & (loc < 95) & ((nb > 22) | ((slope > .16) & (nb > 9)))
fav &= A < 420
# andares: OSM; senao vizinhos parecidos com andares conhecidos; senao regra por zona
kn = np.where(LV > 0)[0]; res = np.maximum(bil(dsm, B[:, 0], B[:, 1]) - bil(dtm, B[:, 0], B[:, 1]), 0)
F = np.where(A < 160, 1 + (r < .62) + (r < .16), np.where(A < 420, 2 + (r * 3).astype(int), 2 + (r * 2).astype(int))).astype(float)
barra = (B[:, 0] > -13500) & (B[:, 0] < 3500) & (B[:, 1] > 1500); jdo = (B[:, 0] > 2300) & barra & (B[:, 1] > 6300)
rec = barra & (B[:, 0] < -8000); sul = (B[:, 0] > 7000) & (B[:, 1] > -3500)
mid = (A > 230) & (A < 1500); r2 = rng.random(len(B))
F = np.where(barra & ~rec & ~jdo & (A > 330) & (A < 1500) & ((res > 2) | (r2 < .45)), 11 + (r2 * 14).astype(int), F)
F = np.where(rec & mid, np.where(r2 < .16, 11 + (r * 7).astype(int), 3 + (r * 3).astype(int)), F); F = np.where(jdo & (A > 150), 3 + (r * 2).astype(int), F)
F = np.where(sul & (A > 180) & (A < 1400), 6 + (r2 * 9).astype(int), F)
F = np.where(~barra & ~sul & rio & mid & (res > 2.2), 4 + (r2 * 9).astype(int), F)
if len(kn) > 50:
    TK = cKDTree(np.stack([B[kn, 0], B[kn, 1], np.log(A[kn]) * 420], 1)); dk, ik = TK.query(np.stack([B[:, 0], B[:, 1], np.log(np.maximum(A, 20)) * 420], 1), k=3)
    pick = kn[ik[np.arange(len(B)), (rng.random(len(B)) * 3).astype(int)]]; m = (dk[:, 0] < 420) & (A > 130); F = np.where(m, LV[pick], F)
F = np.where(fav, 1 + (r < .75) + (r < .3) + (r < .08), F); F = np.where(LV > 0, LV, F)
ind = np.isin(KD.astype(str), ['warehouse', 'industrial', 'hangar', 'supermarket', 'retail', 'train_station', 'shed']); F = np.clip(F, 1, 40)
ty = np.where(F >= 9, 0, np.where(F >= 4, 1, 2)); com = np.isin(KD.astype(str), ['commercial', 'hospital', 'office'])
ty = np.where((A > 900) & (F <= 3), 4, ty); ty = np.where(ind & (F <= 4), 4, ty); ty = np.where(com | ((F >= 5) & (A > 1500)) | ((F >= 6) & (r < .14)), 5, ty)
nobre = barra | sul; big = nobre & ~ind & (ty == 4); F = np.where(big, np.maximum(F, 3), F); ty = np.where(big, np.where(A > 2600, 5, 1), ty)   # Barra/zona sul: condominio, nao galpao
ty = np.where((ty == 2) & (A > 420), np.where(nobre, 1, 4), ty); ty = np.where(fav, 3, ty)
H = np.where(ty == 4, np.clip(5 + np.sqrt(A) * .09 + F, 5, 15), F * 3.05 + np.where(ty == 2, .3, .9)); H = np.where(ty == 3, F * 2.75 + .3, H)
print('predios', ok.sum(), 'tipos', np.bincount(ty[ok]), 'com andares OSM', (LV > 0).sum(), round(time.time()-t0, 1))
bi = np.where(ok & (w > 2) & (h > 2))[0]; bt = np.floor(B[bi, :2] / TS).astype(int)
# ---------------------------------------------------------------- ruas e linhas
ST = {'la': 0, 'mw': 0, 'tr': 1, 'pr': 2, 'lk': 3}; lines = {}
def simp(g, tol):
    return cv2.approxPolyDP(((g - g[0]) * 1.0).astype(np.float32)[:, None], tol, False)[:, 0] + g[0] if len(g) > 2 else g
def add(ty_, br, g, lim):
    if lim: 
        m = TR.query(g)[0] < lim
        if not m.any(): return
    run = [g[0]]; cur = tuple(np.floor(g[0] / TS).astype(int))
    for a, b in zip(g[:-1], g[1:]):
        L = np.hypot(*(b-a)); n = max(1, math.ceil(L / 900))
        for k in range(1, n + 1):
            p = a + (b-a) * k / n; run.append(p); c = tuple(np.floor(p / TS).astype(int))
            if c != cur: lines.setdefault(cur, []).append((ty_, br, run)); run = [p]; cur = c
    if len(run) > 1: lines.setdefault(cur, []).append((ty_, br, run))
for rd in D['roads']: add(ST[rd['t']], int(rd.get('b', 0) or 0), np.array(rd['p'], float), 2600)
pts = {}
for e in el.values():
    t = e.get('tags', {})
    if e['type'] == 'node':
        k = 1 if t.get('highway') == 'bus_stop' else 0
        if k:
            p = np.array([(e['lon']-LO0)*KX, -(e['lat']-LA0)*KY]); pts.setdefault(tuple(np.floor(p / TS).astype(int)), []).append((k, *p))
        continue
    if 'geometry' not in e or 'building' in t: continue
    hw = t.get('highway'); br = int(t.get('bridge', 'no') != 'no'); g = xy(e)
    if t.get('tunnel', 'no') != 'no': continue
    if br and hw in ('footway', 'pedestrian', 'path', 'steps', 'cycleway'): add(7, 1, g, 60)
    elif hw in ('residential', 'unclassified', 'living_street'): add(4, br, simp(g, 1.5), 480)
    elif hw == 'tertiary': add(6, br, simp(g, 1.5), 700)
    elif hw == 'service' and t.get('service') not in ('parking_aisle', 'driveway'): add(5, br, simp(g, 1.5), 300)
    elif t.get('railway') in ('rail', 'light_rail'): add(8, br, simp(g, 1.5), 900)
    elif t.get('power') == 'line': add(9, 0, g, 1200)
# ---------------------------------------------------------------- escrita
os.makedirs('env', exist_ok=True)
for f in glob.glob('env/t_*.bin'): os.remove(f)
def pack(path, meta, bufs):
    off = 0; body = b''
    for k, (a) in bufs.items():
        b = a.tobytes(); meta[k] = [off, a.size, a.dtype.str[1:]]; b += b'\0' * (-len(b) % 4); body += b; off += len(b)
    j = json.dumps(meta, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
    raw = gzip.compress(struct.pack('<I', len(j)) + j + body, 9, mtime=0); open(path, 'wb').write(raw); return len(raw)
def delta(a): a = np.rint(a).astype(np.int32); d = a.copy(); d[:, 1:] -= a[:, :-1]; d[1:, 0] -= a[:-1, 0]; return d.astype(np.int16)
tot = 0; order = np.lexsort((bt[:, 1], bt[:, 0])); bi, bt = bi[order], bt[order]; bk = {}
for n, c in enumerate(map(tuple, bt)): bk.setdefault(c, []).append(bi[n])
EX = ThreadPoolExecutor(8); futs = []
for (i, j) in sorted(ij):
    a, b = (i - TX0) * 128, (j - TZ0) * 128; hh = delta(dtm[b:b+129, a:a+129] * 10)
    c = np.ascontiguousarray(wc[b*4:b*4+512, a*4:a*4+512]); k = np.array(bk.get((i, j), []), int); o = np.array([i * TS, j * TS])
    p = B[k]; q = np.clip(np.rint((p[:, :2] - o) * 16), 0, 65535).astype(np.uint16)
    s = []
    for ty_, br, g in lines.get((i, j), []):
        g = np.clip(np.rint((np.array(g) - o - TS / 2) * 4), -32000, 32000).astype(int); s += [ty_ + 16 * br, len(g)] + g.ravel().tolist()
    pp = [v for u in pts.get((i, j), []) for v in (u[0], int((u[1]-o[0]-TS/2)*4), int((u[2]-o[1]-TS/2)*4))]
    futs.append(EX.submit(pack, f'env/t_{i}_{j}.bin', {}, {'h': hh, 'c': c, 'bx': q[:, 0], 'bz': q[:, 1], 'bw': np.clip(w[k]*10, 20, 65535).astype(np.uint16), 'bd': np.clip(h[k]*10, 20, 65535).astype(np.uint16),
        'by': np.rint((p[:, 4] % math.pi) / math.pi * 256).astype(int).astype(np.uint8), 'bh': np.clip(np.rint(H[k]*2), 4, 255).astype(np.uint8), 'bt': ty[k].astype(np.uint8), 's': np.array(s, np.int16), 'p': np.array(pp, np.int16)}))
tot = sum(f.result() for f in futs)
print('blocos MB', round(tot / 1e6, 1), round(time.time()-t0, 1))
# distante: 256 m
hf = cv2.GaussianBlur(dtm, (0, 0), 2.5)[::8, ::8]; W_ = np.zeros((4,) + (((TZ1-TZ0)*16), ((TX1-TX0)*16)), np.uint8)
LUT = [np.isin(np.arange(256), cl).astype(np.uint8) for cl in ([1, 5], [2], [3], [4, 6])]
for n, cl in enumerate(([1, 5], [2], [3], [4, 6])): 
    m = LUT[n][wc].astype(np.float32); W_[n] = np.rint(cv2.resize(m, (W_.shape[2], W_.shape[1]), interpolation=cv2.INTER_AREA) * 255)
print('far MB', pack('env/far.bin', {'nx': hf.shape[1], 'nz': hf.shape[0]}, {'h': delta(hf * 10), 'w': W_}) / 1e6)
json.dump({'ts': TS, 'x0': TX0, 'z0': TZ0, 'x1': TX1, 'z1': TZ1, 'tiles': sorted(map(list, ij)), 'la0': LA0, 'lo0': LO0, 'kx': KX, 'ky': KY}, open('env/index.json', 'w'), separators=(',', ':'))
print('fim', round(time.time()-t0, 1))
