"""Convert Sony S-Log2/S-Gamut JPEGs to Rec.709 with ONE fixed transform for every frame (no per-frame auto levels).
Usage: grade.py <in_dir> <out_dir> [gain]"""
import os, sys, shutil
from concurrent.futures import ThreadPoolExecutor
import cv2, numpy as np

def rgb2xyz(prim, white=(0.3127, 0.3290)):
    M = np.array([[x / y, 1, (1 - x - y) / y] for x, y in prim]).T
    W = np.array([white[0] / white[1], 1, (1 - white[0] - white[1]) / white[1]])
    return M * np.linalg.solve(M, W)
M = np.linalg.inv(rgb2xyz([(.64, .33), (.30, .60), (.15, .06)])) @ rgb2xyz([(.73, .28), (.14, .855), (.10, -.05)])

def delog(code8):
    x = (code8 * 1023 / 255 - 64) / 876
    hi = 219 * (10 ** ((x - 0.616596 - 0.03) / 0.432699) - 0.037584) / 155
    lo = (x - 0.030001222851889303) / 3.53881278538813
    return np.where(x >= 0.030001222851889303, hi, lo) * 0.9
LUT = delog(np.arange(256, dtype=np.float64)).astype(np.float32)

KNEE = 0.6
def tone(x, gain):
    """Linear below the knee, soft roll-off above it (keeps windows and lamps), then sRGB gamma."""
    x = np.maximum(x * gain, 0)
    x = np.where(x > KNEE, KNEE + (1 - KNEE) * (1 - np.exp(-(x - KNEE) / (1 - KNEE))), x)
    return np.where(x <= .0031308, 12.92 * x, 1.055 * np.power(np.maximum(x, 1e-9), 1 / 2.4) - .055)

def grade(bgr, gain):
    lin = LUT[bgr][..., ::-1] @ M.T.astype(np.float32)
    return (tone(lin, gain)[..., ::-1] * 255 + .5).clip(0, 255).astype(np.uint8)

def main(src, dst, gain=1.4):
    os.makedirs(dst)
    names = sorted(f for f in os.listdir(src) if f.endswith('.jpg'))
    def one(n):
        img = cv2.imread(os.path.join(src, n))
        if img is None or not cv2.imwrite(os.path.join(dst, n), grade(img, gain), [cv2.IMWRITE_JPEG_QUALITY, 95]):
            raise RuntimeError(n)
    with ThreadPoolExecutor(4) as ex: list(ex.map(one, names))
    shutil.copy(os.path.join(src, 'manifest.json'), dst)
    print(len(names), 'frames graded')
if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], *(float(a) for a in sys.argv[3:4]))
