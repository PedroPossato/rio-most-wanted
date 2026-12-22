"""Mosaico: DSM (Copernicus) -> dsm.npy / dtm.npy (32 m) e classes WorldCover -> wc8.npy (8 m)."""
import numpy as np, cv2, tifffile, time
from env_common import *
from scipy.ndimage import gaussian_filter
t0 = time.time()
M = np.zeros((7200, 10800), np.float32)   # lat -22..-24, lon -45..-42
for i, a in enumerate((23, 24)):
    for j, b in enumerate((45, 44, 43)):
        M[i*3600:(i+1)*3600, j*3600:(j+1)*3600] = cv2.imread(f'raw_env/cop/S{a}_00_W0{b}_00.tif', -1)
xs = X0 + np.arange(NX) * RES; zs = Z0 + np.arange(NZ) * RES
u = ((LO0 + xs / KX) + 45) * 3600 - .5; v = (-22 - (LA0 - zs / KY)) * 3600 - .5
dsm = cv2.remap(M, np.tile(u.astype(np.float32), (NZ, 1)), np.tile(v.astype(np.float32)[:, None], (1, NX)), cv2.INTER_LINEAR)
k = np.ones((5, 5), np.uint8); op = cv2.dilate(cv2.erode(dsm, k), k); op = cv2.GaussianBlur(cv2.min(op, cv2.GaussianBlur(dsm, (0, 0), 2)), (0, 0), 1.6)
K = np.ones((23, 23), np.uint8); rel = cv2.dilate(op, K) - cv2.erode(op, K)
w = np.clip((rel - 35) / 70, 0, 1); w = cv2.GaussianBlur(w * w * (3 - 2 * w), (0, 0), 4)
dtm = op * (1 - w) + (cv2.GaussianBlur(dsm, (0, 0), .8)) * w
print('dem', dsm.shape, dsm.max(), round(time.time() - t0, 1))
W = tifffile.TiffFile('raw_env/wc.tif').pages[0]; print(W.shape)
wc = W.asarray()                          # 36000 x 36000, lat -21..-24, lon -45..-42
n8x, n8z = (NX - 1) * 4, (NZ - 1) * 4
xi = (((LO0 + (X0 + (np.arange(n8x) + .5) * 8) / KX) + 45) * 12000).astype(int); zi = ((-21 - (LA0 - (Z0 + (np.arange(n8z) + .5) * 8) / KY)) * 12000).astype(int)
c = wc[np.clip(zi, 0, 35999)][:, np.clip(xi, 0, 35999)]; del wc
# 0 grama 1 arvore 2 urbano 3 agua 4 areia/solo 5 mangue 6 rocha 7 lavoura
L = np.zeros(256, np.uint8); L[[10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100, 0]] = [1, 0, 0, 7, 2, 4, 6, 3, 5, 5, 0, 3]
c = L[c]
wf = cv2.resize((c == 3).astype(np.float32), (NX - 1, NZ - 1), interpolation=cv2.INTER_AREA); wf = np.pad(wf, ((0, 1), (0, 1)), 'edge')
sea = (wf > .5) & (dtm < 3.5); dtm[sea] = 0
dtm = np.where((wf > .02) & (wf <= .5) & (dtm < 6), np.minimum(dtm, 1.2), dtm); dtm = np.maximum(dtm, 0)
np.save('raw_env/dsm.npy', dsm); np.save('raw_env/dtm.npy', dtm.astype(np.float32)); np.save('raw_env/wc8.npy', c)
print('classes', np.bincount(c.ravel()) / c.size, round(time.time() - t0, 1))
