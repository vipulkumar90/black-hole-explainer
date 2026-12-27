"""Builds the real sky behind the black hole from two open sources (Pillow, numpy and scipy needed):

  eso0932a.tif  https://cdn.eso.org/images/original/eso0932a.tif   ESO/S. Brunier, CC BY 4.0
  hyg.csv       hygdata_v41.csv, github.com/astronexus/HYG-Database   David Nash, CC BY-SA 4.0

  python scripts/sky/build_sky.py <folder with both files>   -> src/assets/sky-4k.webp, sky-2k.webp, stars.bin

The photo keeps the Milky Way, nebulae and galaxies. Its stars and planets are removed, because a star in a picture
smears when the hole bends it; the brightest real stars come back from the catalogue as sharp points.
"""
import csv, gzip, sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as nd

SRC, OUT = Path(sys.argv[1]), Path(__file__).parents[2] / 'src/assets'
GRID, PER_CELL = 64, 2  # must match blackhole.frag.glsl and loadSky.ts
WRAP = ('nearest', 'grid-wrap')

# J2000 equatorial -> galactic (x: to the galactic centre, y: to longitude 90, z: to the galactic north pole)
GAL = np.array([[-0.0548755604, -0.8734370902, -0.4838350155],
                [0.4941094279, -0.4448296300, 0.7469822445],
                [-0.8676661490, -0.1980763734, 0.4559837762]])


def catalogue():
    """Unit vectors (galactic), magnitudes and colour indices of all stars but the Sun."""
    v, m, c = [], [], []
    for r in csv.DictReader(open(SRC / 'hyg.csv', encoding='utf8')):
        if r['id'] == '0' or float(r['mag']) > 7.5:
            continue
        a, d = float(r['rarad']), float(r['decrad'])
        v.append((np.cos(d) * np.cos(a), np.cos(d) * np.sin(a), np.sin(d)))
        m.append(float(r['mag']))
        c.append(float(r['ci'] or 0.6))
    return np.array(v) @ GAL.T, np.array(m), np.array(c)


def basis(l, b):
    return np.stack([np.ones_like(l), np.sin(l), np.cos(l), np.sin(2 * l), np.cos(2 * l),
                     b, b * b, np.sin(l) * b, np.cos(l) * b, b**3], -1)


def register(im, vec, mag):
    """The photo is turned by about 3 degrees against true galactic coordinates: fit the offset on its bright stars."""
    H, W = im.shape[:2]
    light = im.mean(2)
    soft = nd.gaussian_filter(light, 2, mode=WRAP)
    py, px = np.nonzero((soft == nd.maximum_filter(soft, 25, mode=WRAP)) & (soft > 60))
    pv = nd.gaussian_filter(light, 6, mode=WRAP)[py, px]
    l, b = np.arctan2(vec[:, 1], vec[:, 0]), np.arcsin(vec[:, 2])
    x0, y0, B = (W / 2 - l / (2 * np.pi) * W) % W, H / 2 - b / np.pi * H, basis(l, b)
    cx, cy = np.zeros(10), np.zeros(10)
    cx[0] = 60
    for n, (reach, faintest) in enumerate([(70, 1.3), (50, 1.8), (35, 2.3), (25, 2.7), (18, 3.2), (14, 3.2), (12, 3.2)]):
        idx, dx, dy = [], [], []
        for i in np.nonzero((np.abs(b) < 1.13) & (mag < faintest))[0]:
            ex, ey = (px - x0[i] - B[i] @ cx + W / 2) % W - W / 2, py - y0[i] - B[i] @ cy
            d = np.hypot(ex * np.cos(b[i]), ey)
            near = np.nonzero(d < reach)[0]
            if len(near):
                j = near[np.argmax(pv[near] * np.exp(-((d[near] / reach) ** 2)))]
                idx.append(i), dx.append(ex[j] + B[i] @ cx), dy.append(ey[j] + B[i] @ cy)
        dx, dy, terms = np.array(dx), np.array(dy), 10 if n > 1 else 1
        A, w = B[idx][:, :terms], np.ones(len(idx))
        for _ in range(15):
            cx, cy = np.zeros(10), np.zeros(10)
            cx[:terms] = np.linalg.lstsq(A * w[:, None], dx * w, rcond=None)[0]
            cy[:terms] = np.linalg.lstsq(A * w[:, None], dy * w, rcond=None)[0]
            off = np.hypot(dx - B[idx] @ cx, dy - B[idx] @ cy)
            w = 1 / (1 + (off / 4) ** 2)
    print(f'registered on {len(idx)} stars, median error {np.median(off):.2f} px')
    assert np.median(off) < 2
    return cx, cy


def disk(r, k=1.0):
    n = int(np.ceil(r * k))
    y, x = np.mgrid[-int(r) : int(r) + 1, -n : n + 1]
    return (x / k) ** 2 + y**2 <= r * r + 0.5


def opened(im, r):
    """Removes everything narrower than the disk (stars), in bands: near the poles stars are stretched sideways."""
    H = im.shape[0]
    out = np.empty_like(im)
    for y0 in range(0, H, 150):
        y1 = min(H, y0 + 150)
        k = min(6, 1 / max(np.cos(abs(0.5 - (y0 + y1) / 2 / H) * np.pi), 0.1))
        a, e = max(0, y0 - 60), min(H, y1 + 60)
        for c in range(3):
            out[y0:y1, :, c] = nd.grey_opening(im[a:e, :, c], footprint=disk(r, k), mode='wrap')[y0 - a : y1 - a]
    return out


def evened(im):
    """The photo was once a JPEG: its 8 x 8 blocks leave a faint grid. Divide by the mean brightness of each block position."""
    H, W = im.shape[:2]
    light = im.mean(2) + 0.5
    ratio = light / nd.gaussian_filter(light, 8, mode=WRAP)
    for y0 in range(0, H, 120):
        part = ratio[y0 : y0 + 120].reshape(-1, 8, W // 8, 8)
        grid = np.median(part, axis=(0, 2))
        im[y0 : y0 + 120] /= np.tile(grid / grid.mean(), (120 // 8, W // 8))[..., None]
    return im


def photo(vec, mag):
    im = np.asarray(Image.open(SRC / 'eso0932a.tif').convert('RGB')).astype(np.float32)
    H, W = im.shape[:2]
    cx, cy = register(im, vec[mag < 3.2], mag[mag < 3.2])
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    B = basis((0.5 - (xx + 0.5) / W) * 2 * np.pi, (0.5 - (yy + 0.5) / H) * np.pi)
    sx, sy = xx + B @ cx, np.clip(yy + B @ cy, 0, H - 1)
    soft = evened(opened(im, 2))
    soft = np.stack([nd.map_coordinates(soft[..., c], [sy, sx % W], order=1, mode='grid-wrap') for c in range(3)], 2)

    # What is left of the brightest stars and of the planets: small bright spots. Real objects of that size stay.
    keep = np.zeros((H, W), bool)
    for l, b, deg in [(209, -19.4, 1.5), (206.5, -17, 2), (166.5, -23.5, 1.6), (121.2, -21.6, 2.2), (133.6, -31.3, 1),
                      (280.5, -32.9, 6), (302.8, -44.3, 3.5), (305.9, -44.9, 0.6), (309.1, 15, 0.7)]:
        x, y = (0.5 - l / 360) % 1 * W, (0.5 - b / 180) * H
        keep |= np.hypot(((xx - x + W / 2) % W - W / 2) * np.cos(np.radians(b)), yy - y) < deg / 180 * H
    wide = opened(soft[::2, ::2], 7).repeat(2, 0).repeat(2, 1)  # half size: much faster, and only a filling
    fill = np.stack([nd.gaussian_filter(wide[..., c], 8, mode=WRAP) for c in range(3)], 2)
    # inside the Milky Way small bright spots are clusters and nebulae: leave them
    spot = ((soft - wide).max(2) > 40) & (fill.max(2) < 30) & (np.abs(yy / H - 0.5) * 180 > 9) & ~keep
    a = nd.gaussian_filter(nd.binary_dilation(spot, disk(11)).astype(np.float32), 2.5, mode=WRAP)[..., None]
    soft = soft * (1 - a) + fill * a

    soft = np.stack([nd.gaussian_filter(soft[..., c], 1.2, mode=WRAP) for c in range(3)], 2)
    # Empty sky holds only camera noise: smooth it, the more the darker it is.
    calm = np.stack([nd.gaussian_filter(soft[..., c], 12, mode=WRAP) for c in range(3)], 2)
    a = np.clip((17 - calm.max(2)) / 10, 0, 1) * (1 - nd.gaussian_filter(keep.astype(np.float32), 6, mode=WRAP))
    bright = nd.gaussian_filter(np.clip((soft.max(2) - calm.max(2) - 10) / 10, 0, 1), 2, mode=WRAP)  # small nebulae
    a = (a * (1 - np.clip(bright * 2, 0, 1)))[..., None]
    soft = np.clip(soft * (1 - a) + calm * a - 3.5, 0, None) * 255 / 251.5  # and take away the photo's grey floor
    # Stored brighter than it is (skyPhoto() in the shader undoes it): compression would crush the dark sky to blocks.
    pic = Image.fromarray((255 * (soft / 255).clip(0, 1) ** 0.6).round().astype(np.uint8))
    for name, w in (('sky-4k', 4096), ('sky-2k', 2048)):
        pic.resize((w, w // 2), Image.LANCZOS).save(OUT / f'{name}.webp', quality=92, method=6)


def stars(vec, mag, ci):
    """A texture of cube-map cells, `PER_CELL` stars each: x and y in the cell, brightness, colour (0 = no star)."""
    grid = np.zeros((6 * GRID, GRID, PER_CELL, 4), np.uint8)
    used = np.zeros((6 * GRID, GRID), int)
    kept = []
    for i in np.argsort(mag):
        v = vec[i]
        axis = int(np.argmax(np.abs(v)))
        face = axis * 2 + (v[axis] < 0)
        uv = (np.array([v[(axis + 1) % 3], v[(axis + 2) % 3]]) / abs(v[axis]) * 0.5 + 0.5) * GRID
        uv = uv.clip(0.2, GRID - 0.2)  # the shader looks at one cube face only: a star on its edge would be cut in half
        x, y = uv.astype(int)
        n = used[face * GRID + y, x]
        if n == PER_CELL:
            continue
        used[face * GRID + y, x] += 1
        fx, fy = (uv - (x, y)) * 255
        grid[face * GRID + y, x, n] = (round(fx), round(fy), max(1, round(255 * (1 - (mag[i] + 1.5) / 9.5))),
                                       round(255 * np.clip((ci[i] + 0.4) / 2.4, 0, 1)))
        kept.append(mag[i])
    (OUT / 'stars.bin').write_bytes(gzip.compress(grid.tobytes(), 9, mtime=0))
    print(len(kept), 'stars, faintest', max(kept))


vec, mag, ci = catalogue()
stars(vec, mag, ci)
photo(vec, mag)
for f in ('sky-4k.webp', 'sky-2k.webp', 'stars.bin'):
    print(f, (OUT / f).stat().st_size // 1024, 'KB')
