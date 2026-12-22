"""Baixa os dados brutos do ambiente (relevo, cobertura do solo, predios) para raw_env/.
Uso: python fetch_env.py dem|wc|ms   (retomavel: pula o que ja existe)
Fontes: AWS Terrain Tiles (terrarium), ESA WorldCover 2021 v200, Microsoft Global ML Buildings."""
import sys, os, math, json, urllib.request, time
from concurrent.futures import ThreadPoolExecutor
RAW = 'raw_env'
t = open('map_data.js', encoding='utf8').read()
D = json.loads(t[t.index('{'):t.rindex('}') + 1])
LA0, LO0 = D['center']; KY = 110540.0; KX = 111320 * math.cos(math.radians(LA0))
def ll(x, z): return LA0 - z / KY, LO0 + x / KX
def tile(lat, lon, z):
    n = 2 ** z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
def get(url, dst, tries=5):
    if os.path.exists(dst): return
    for k in range(tries):
        try:
            b = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'map-game/1.0'}), timeout=120)
            with open(dst + '.part', 'wb') as f:
                while True:
                    c = b.read(1 << 20)
                    if not c: break
                    f.write(c)
            os.replace(dst + '.part', dst); return
        except Exception as e:
            err = e; time.sleep(1.5 * (k + 1))
    print('FALHOU', url, err)
def dem():
    X = [p[0] for r in D['routes'] for p in r['pts']]; Z = [p[1] for r in D['routes'] for p in r['pts']]
    jobs = set()
    la1, lo1 = ll(min(X) - 32000, min(Z) - 32000); la2, lo2 = ll(max(X) + 32000, max(Z) + 32000)
    a = tile(la1, lo1, 11); b = tile(la2, lo2, 11)
    for x in range(a[0], b[0] + 1):
        for y in range(a[1], b[1] + 1): jobs.add((11, x, y))
    for r in D['routes']:
        P = r['pts']
        for i in range(len(P) - 1):
            n = max(1, int(math.hypot(P[i+1][0]-P[i][0], P[i+1][1]-P[i][1]) // 800))
            for k in range(n + 1):
                x = P[i][0] + (P[i+1][0]-P[i][0]) * k / n; z = P[i][1] + (P[i+1][1]-P[i][1]) * k / n
                for ox in (-2500, 0, 2500):
                    for oz in (-2500, 0, 2500): jobs.add((13,) + tile(*ll(x + ox, z + oz), 13))
    print(len(jobs), 'tiles')
    with ThreadPoolExecutor(12) as ex:
        list(ex.map(lambda j: get(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{j[0]}/{j[1]}/{j[2]}.png',
                                  f'{RAW}/dem/{j[0]}_{j[1]}_{j[2]}.png'), sorted(jobs)))
def wc():
    get('https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_S24W045_Map.tif', f'{RAW}/wc.tif')
def ms():
    c = urllib.request.urlopen('https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv', timeout=60).read().decode().splitlines()
    want = {'211200000', '211200012', '211200003', '211200001'}
    L = [l.split(',') for l in c]
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(lambda f: get(f[2], f'{RAW}/ms/{f[1]}.csv.gz'), [f for f in L if f[0] == 'Brazil' and f[1] in want]))
{'dem': dem, 'wc': wc, 'ms': ms}[sys.argv[1]](); print('ok', sys.argv[1])
