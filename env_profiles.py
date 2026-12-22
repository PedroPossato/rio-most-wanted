"""Perfil real de elevacao de cada rota (20 m) -> env/profiles.json (int, 0,1 m)."""
import json, numpy as np
from env_common import *
from scipy.ndimage import gaussian_filter1d, percentile_filter
dtm = np.load('raw_env/dtm.npy'); ST = 20
def lim(y, g):
    a = y.copy(); b = y.copy()
    for i in range(1, len(y)): a[i] = min(a[i], a[i-1] + g*ST); b[i] = max(b[i], b[i-1] - g*ST)
    for i in range(len(y)-2, -1, -1): a[i] = min(a[i], a[i+1] + g*ST); b[i] = max(b[i], b[i+1] - g*ST)
    return (a + b) / 2
def low(y, g):
    a = y.copy()
    for i in range(1, len(y)): a[i] = min(a[i], a[i-1] + g*ST)
    for i in range(len(y)-2, -1, -1): a[i] = min(a[i], a[i+1] + g*ST)
    return a
def runs(m):
    d = np.diff(np.concatenate([[0], m.astype(int), [0]])); return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))
def profile(R, S):
    q = dens(R['pts'], ST); x, z = q[:, 0], q[:, 1]; n = len(q)
    ss = q[:, 5]; tun = np.zeros(n, bool); br = np.zeros(n, bool)
    for a, b in S['tun']: tun |= (ss >= a) & (ss <= b)
    for a, b in S['br']: br |= (ss >= a - 10) & (ss <= b + 10)
    br &= ~tun
    g = bil(dtm, x, z); g = percentile_filter(g, 35, size=9, mode='nearest'); y = g.copy()
    vale = np.min([bil(dtm, x + ox, z + oz) for ox in (-60, 0, 60) for oz in (-60, 0, 60)], axis=0)
    for a, b in runs(tun):
        L = (b - a) * ST; m = 3 if L > 300 else 1
        if L > 300:
            for e in (range(max(0, a - 6), a), range(b, min(n, b + 6))):
                for q_ in e: y[q_] = min(y[q_], vale[q_])
        i, j = max(0, a - m), min(n - 1, b + m - 1); y[i:j+1] = np.linspace(y[i], y[j], j - i + 1)
    y = gaussian_filter1d(y, 3.0, mode='nearest')
    y = .85 * low(y, .055) + .15 * lim(y, .07)      # estrada corta o morro em vez de subir nele
    base = y.copy()
    for a, b in runs(br):
        L = (b - a) * ST
        i, j = max(0, a - 1), min(n - 1, b); k = np.arange(a, b); line = np.interp(k, [i, j], [base[i], base[j]])
        d = np.minimum(k - a, b - 1 - k) * ST
        if a <= 1: d = (b - 1 - k) * ST
        if b >= n - 1: d = (k - a) * ST
        up = 6.4 * np.clip((d + 60) / 170, 0, 1) if L >= 140 else 0.8
        y[a:b] = np.maximum(line, np.maximum(base[a:b], .6) + up)
    y = gaussian_filter1d(lim(gaussian_filter1d(y, 2.6, mode='nearest'), .075), 2.0, mode='nearest')
    return np.maximum(y, .8), q, g
if __name__ == '__main__':
    import pickle
    SP = pickle.load(open('raw_env/spans.pkl', 'rb')); out = []
    for R, S in zip(D['routes'], SP):
        y, q, g = profile(R, S); gr = np.abs(np.diff(y)) / ST; m = np.array([not any(a - 40 <= s <= b + 40 for a, b in S['tun']) for s in q[:, 5]])
        print(f"{R['from'][:10]:>10}>{R['to'][:10]:10} km{q[-1,5]/1000:6.1f} y {y.min():5.1f}..{y.max():6.1f} rampa {gr.max()*100:.1f}% corte max {(g-y)[m].max():.0f} aterro {(y-g)[m].max():.0f}")
        v = [int(round(a * 10)) for a in y]
        out.append({'y': [v[0]] + [int(a) for a in np.diff(v)], 'tun': [[int(a), int(b)] for a, b in S['tun']], 'br': [[int(a), int(b)] for a, b in S['br']], 'exits': S['exits']})
    json.dump({'step': ST, 'r': out}, open('env/routes.json', 'w', encoding='utf8'), separators=(',', ':'), ensure_ascii=False)
