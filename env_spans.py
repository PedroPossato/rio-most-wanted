"""Trechos exatos de tunel/ponte e saidas de cada rota, medidos na geometria OSM original."""
import json, glob, pickle, numpy as np
from env_common import *
from scipy.spatial import cKDTree
def ways():
    W = {}
    for f in ['roads_raw.json', 'linha_amarela_raw.json'] + sorted(glob.glob('ext_*.json')):
        for e in json.load(open(f, encoding='utf8'))['elements']:
            if e['type'] == 'way' and 'geometry' in e and 'highway' in e.get('tags', {}): W[e['id']] = e
    return W
def build():
    W = ways(); P, F, V = [], [], []; links = []
    for e in W.values():
        t = e['tags']; g = np.array([((p['lon']-LO0)*KX, -(p['lat']-LA0)*KY) for p in e['geometry']])
        tu = int(t.get('tunnel', 'no') in ('yes', 'building_passage')); br = int(t.get('bridge', 'no') != 'no')
        if t['highway'].endswith('_link') : links.append((g, (t.get('destination') or t.get('name') or '').split(';')[0].strip(), t['highway']))
        for a, b in zip(g[:-1], g[1:]):
            L = np.hypot(*(b-a)); n = max(1, int(L // 5)); k = (np.arange(n) + .5) / n
            P.append(a + (b-a)*k[:, None]); F.append(np.tile([tu, br], (n, 1))); V.append(np.tile((b-a)/max(L, .01), (n, 1)))
    P = np.concatenate(P); F = np.concatenate(F); V = np.concatenate(V); T = cKDTree(P)
    names = {}; out = []
    for R in D['routes']:
        q = dens(R['pts'], 5); xy = q[:, :2]; dv = np.gradient(xy, axis=0); dv /= np.hypot(*dv.T)[:, None] + 1e-9
        d, i = T.query(xy, k=6)
        par = np.abs((V[i] * dv[:, None]).sum(2)) > .9; cost = d + (~par) * 30; j = cost.argmin(1); idx = i[np.arange(len(q)), j]
        fl = F[idx].astype(float)
        def spans(m, gap, mn):
            m = np.concatenate([[0], m.astype(int), [0]]); e = np.diff(m); r = [[a*5, b*5] for a, b in zip(np.where(e == 1)[0], np.where(e == -1)[0])]
            o = []
            for s in r:
                if o and s[0] - o[-1][1] < gap: o[-1][1] = s[1]
                else: o.append(s)
            return [s for s in o if s[1] - s[0] >= mn]
        tun = spans(fl[:, 0] > 0, 15, 15); br = spans((fl[:, 1] > 0) & (fl[:, 0] == 0), 25, 10)
        TR = cKDTree(xy); ex = []
        for g, nm, hw in links:
            if hw not in ('motorway_link', 'trunk_link', 'primary_link'): continue
            for kind, a, b in (('out', g[0], g[min(len(g)-1, 3)]), ('in', g[-1], g[max(-4, -len(g))])):
                dd, ii = TR.query(a)
                if dd > 3 or q[ii, 5] < 200 or q[ii, 5] > q[-1, 5] - 200: continue
                u = (b - a) / (np.hypot(*(b-a)) + 1e-9)
                al = (u * dv[ii]).sum() * (1 if kind == 'out' else -1)
                if al < .3: continue
                db, _ = TR.query(g[-1] if kind == 'out' else g[0]); dm, _ = TR.query(g[len(g)//2])
                if max(db, dm) < 6: continue                       # a propria rota segue por esta alca
                side = (b[0]-a[0]) * -dv[ii][1] + (b[1]-a[1]) * dv[ii][0]
                ex.append({'s': int(q[ii, 5]), 'k': kind, 'side': 1 if side > 0 else -1, 'n': nm})
        ex.sort(key=lambda e: e['s']); de = []
        for e in ex:
            if de and any(o['k'] == e['k'] and o['side'] == e['side'] and e['s'] - o['s'] < 90 for o in de[-3:]): continue
            de.append(e)
        num, last = 0, -1e9
        for e in de:
            if e['k'] == 'out':
                if e['s'] - last > 450: num += 1
                last = e['s']; e['num'] = f'{num:02d}'
            if not e['n']:
                c = [o for o in R['exits'] if o['n'] and o['k'] == e['k'] and o['side'] == e['side'] and abs(o['s'] - e['s']) < 700]
                if c: e['n'] = min(c, key=lambda o: abs(o['s'] - e['s']))['n']
        toll = R['toll']
        out.append({'tun': tun, 'br': br, 'exits': de, 'off': float(np.percentile(d[:, 0], 99))})
    return out
if __name__ == '__main__':
    o = build(); pickle.dump(o, open('raw_env/spans.pkl', 'wb'))
    for R, s in zip(D['routes'], o):
        print(R['from'][:8], '>', R['to'][:8], 'tun', s['tun'], '| pontes', len(s['br']), 'maior', max([b-a for a, b in s['br']] or [0]), '| saidas', len(R['exits']), '->', len(s['exits']), 'p99 dist %.1f' % s['off'])
