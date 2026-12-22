"""Filtra os contornos da Microsoft para perto das rotas -> raw_env/ms/<qk>.npz (retangulo minimo por predio)."""
import sys, gzip, re, math, json, numpy as np, cv2
from scipy.spatial import cKDTree
t = open('map_data.js', encoding='utf8').read(); D = json.loads(t[t.index('{'):t.rindex('}') + 1])
LA0, LO0 = D['center']; KY = 110540.0; KX = 111320 * math.cos(math.radians(LA0))
pts = []
for r in D['routes']:
    P = np.array([p[:2] for p in r['pts']], float)
    for a, b in zip(P[:-1], P[1:]):
        n = max(1, int(np.hypot(*(b - a)) // 40)); pts.append(a + (b - a) * (np.arange(n) / n)[:, None])
T = cKDTree(np.concatenate(pts))
qk = sys.argv[1]; first = re.compile(rb'\[\[\[(-?[\d.]+), ?(-?[\d.]+)\]')
lines, xy = [], []
occ = set((int(p[0] // 1500) + i, int(p[1] // 1500) + j) for p in np.concatenate(pts) for i in (-1, 0, 1) for j in (-1, 0, 1))
with gzip.open(f'raw_env/ms/{qk}.csv.gz', 'rb') as f:
    for l in f:
        m = first.search(l)
        if not m: continue
        x = (float(m[1]) - LO0) * KX; z = -(float(m[2]) - LA0) * KY
        if (int(x // 1500), int(z // 1500)) in occ: lines.append(l); xy.append((x, z))
d, _ = T.query(np.array(xy), distance_upper_bound=1300)
out = []
for l, dd in zip(lines, d):
    if not dd < 1300: continue
    c = np.array(json.loads(l[l.index(b'{'):])['geometry']['coordinates'][0], float)
    p = np.stack([(c[:, 0] - LO0) * KX, -(c[:, 1] - LA0) * KY], 1)
    o = p[0].copy(); q = (p - o).astype(np.float32)
    A = abs(cv2.contourArea(q))
    if A < 14: continue
    (cx, cy), (w, h), ang = cv2.minAreaRect(q)
    out.append((o[0] + cx, o[1] + cy, w, h, math.radians(ang), A, dd))
np.savez_compressed(f'raw_env/ms/{qk}.npz', b=np.array(out, np.float64)); print(qk, len(lines), len(out))
