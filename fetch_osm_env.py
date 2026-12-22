"""Baixa do Overpass, por celula de ~2,5 km ao longo das rotas: predios com andares, ruas locais,
passarelas, favelas, praias, torres de energia. Retomavel (raw_env/osm/*.json)."""
import os, math, json, time, random, urllib.request, urllib.parse, sys
from concurrent.futures import ThreadPoolExecutor
t = open('map_data.js', encoding='utf8').read()
D = json.loads(t[t.index('{'):t.rindex('}') + 1])
LA0, LO0 = D['center']; KY = 110540.0; KX = 111320 * math.cos(math.radians(LA0))
C = 2500
cells = {}
for r in D['routes']:
    P = r['pts']
    for i in range(len(P) - 1):
        n = max(1, int(math.hypot(P[i+1][0]-P[i][0], P[i+1][1]-P[i][1]) // 150))
        for k in range(n + 1):
            x = P[i][0] + (P[i+1][0]-P[i][0]) * k / n; z = P[i][1] + (P[i+1][1]-P[i][1]) * k / n
            for ox in (-350, 350):
                for oz in (-350, 350):
                    c = (math.floor((x+ox)/C), math.floor((z+oz)/C)); cells[c] = cells.get(c, 0) + 1
todo = [c for c in sorted(cells, key=lambda c: abs(c[0]) + abs(c[1])) if not os.path.exists(f'raw_env/osm/{c[0]}_{c[1]}.json')]
print(len(cells), 'celulas;', len(todo), 'faltam', flush=True)
MIR = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']
def one(c):
    la1 = LA0 - (c[1]+1)*C/KY; la2 = LA0 - c[1]*C/KY; lo1 = LO0 + c[0]*C/KX; lo2 = LO0 + (c[0]+1)*C/KX
    b = f'({la1:.5f},{lo1:.5f},{la2:.5f},{lo2:.5f})'
    q = (f'[out:json][timeout:60];(way["building"]["building:levels"]{b};way["building"]["height"]{b};'
         f'way["building"~"^(warehouse|industrial|retail|commercial|supermarket|church|hospital|school|apartments|house|shed|hangar|train_station)$"]{b};'
         f'way["highway"~"^(residential|unclassified|living_street|service|tertiary)$"]{b};'
         f'way["highway"~"^(footway|pedestrian|path|steps|cycleway)$"]["bridge"]{b};'
         f'way["landuse"]{b};way["residential"]{b};way["leisure"~"^(park|pitch|golf_course|swimming_pool|stadium)$"]{b};'
         f'way["natural"~"^(beach|sand|bare_rock|cliff|wetland)$"]{b};node["power"~"^(tower|pole)$"]{b};way["power"="line"]{b};'
         f'way["railway"~"^(rail|subway|light_rail)$"]{b};way["barrier"~"^(wall|noise_barrier)$"]{b};node["highway"="bus_stop"]{b};);out tags geom;')
    for k in range(40):
        u = MIR[0] if k % 4 != 3 else MIR[1 + (k // 4) % 2]
        try:
            r = urllib.request.urlopen(urllib.request.Request(u, data=urllib.parse.urlencode({'data': q}).encode(), headers={'User-Agent': 'map-game/1.0'}), timeout=75).read()
            d = json.loads(r)
            if d.get('remark'): raise ValueError(d['remark'][:80])
            open(f'raw_env/osm/{c[0]}_{c[1]}.json', 'wb').write(r); print(c, len(d['elements']), k, flush=True); return
        except Exception as e:
            time.sleep(3 + random.random() * 5)
    print('FALHOU', c, flush=True)
with ThreadPoolExecutor(3) as ex: list(ex.map(one, todo))
print('fim', flush=True)
