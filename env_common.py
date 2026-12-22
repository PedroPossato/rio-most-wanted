import json, math, numpy as np
t = open('map_data.js', encoding='utf8').read(); D = json.loads(t[t.index('{'):t.rindex('}') + 1])
LA0, LO0 = D['center']; KY = 110540.0; KX = 111320 * math.cos(math.radians(LA0))
TS = 4096; RES = 32
_X = np.array([p[0] for r in D['routes'] for p in r['pts']]); _Z = np.array([p[1] for r in D['routes'] for p in r['pts']])
TX0 = math.floor((_X.min() - 34000) / TS); TX1 = math.ceil((_X.max() + 34000) / TS)
TZ0 = math.floor((_Z.min() - 34000) / TS); TZ1 = math.ceil((_Z.max() + 34000) / TS)
X0, Z0 = TX0 * TS, TZ0 * TS
NX, NZ = (TX1 - TX0) * (TS // RES) + 1, (TZ1 - TZ0) * (TS // RES) + 1
def bil(A, x, z, res=RES, x0=X0, z0=Z0):
    u = np.clip((np.asarray(x) - x0) / res, 0, A.shape[1] - 1.001); v = np.clip((np.asarray(z) - z0) / res, 0, A.shape[0] - 1.001)
    i = u.astype(int); j = v.astype(int); f = u - i; g = v - j
    return (A[j, i]*(1-f) + A[j, i+1]*f)*(1-g) + (A[j+1, i]*(1-f) + A[j+1, i+1]*f)*g
def dens(P, step):
    """P [[x,z,tun,ln,br,onc]..] -> amostras a cada step: x,z,tun,half,br,s"""
    P = [list(map(float, p[:6])) + [0]*(6-len(p)) for p in P]; out = []; s0 = 0
    for a, b in zip(P[:-1], P[1:]):
        L = math.hypot(b[0]-a[0], b[1]-a[1]); k = math.ceil(s0 / step) * step
        while k < s0 + L:
            t_ = (k - s0) / L; out.append((a[0]+(b[0]-a[0])*t_, a[1]+(b[1]-a[1])*t_, a[2], ((a[3] or 3)+a[5])*1.8+.6, a[4], k)); k += step
        s0 += L
    a = P[-1]; out.append((a[0], a[1], a[2], ((a[3] or 3)+a[5])*1.8+.6, a[4], s0)); return np.array(out)
