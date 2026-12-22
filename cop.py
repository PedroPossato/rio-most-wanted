import urllib.request,os
from concurrent.futures import ThreadPoolExecutor
def g(n):
    d=f'raw_env/cop/{n}.tif'
    if os.path.exists(d): return n,'ok'
    u=f'https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_{n}_DEM/Copernicus_DSM_COG_10_{n}_DEM.tif'
    try:
        b=urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'map-game/1.0'}),timeout=100).read(); open(d,'wb').write(b); return n,len(b)
    except Exception as e: return n,e
with ThreadPoolExecutor(6) as ex: print(*ex.map(g,[f'S{a}_00_W0{b}_00' for a in (23,24) for b in (43,44,45)]),sep='\n')
