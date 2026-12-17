"""gstrain.py <data dir> <out dir> [--steps N] [--cap N]   Gaussian splat trainer (gsplat + MCMC densification).
Data: undistorted COLMAP folder (images/, sparse/ with PINHOLE cameras), already levelled so that +z is up.
Every 8th photo is kept out of training and used for scoring. Writes splat.ply, eval.json, renders/."""
import argparse, json, math, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import cv2, numpy as np, torch, torch.nn.functional as F
from gsplat import rasterization
from gsplat.strategy import MCMCStrategy
from scipy.spatial import cKDTree
p = argparse.ArgumentParser(); p.add_argument('data'); p.add_argument('out'); p.add_argument('--steps', type=int, default=50000); p.add_argument('--cap', type=int, default=4000000)
p.add_argument('--stop', type=int, default=0, help='run only this many steps of the schedule (tests)'); p.add_argument('--lr-means', type=float, default=2e-5); p.add_argument('--lr-opac', type=float, default=1e-2)
p.add_argument('--lr-scale', type=float, default=1e-2); p.add_argument('--noise', type=float, default=5e5); p.add_argument('--reg', type=float, default=0.01); p.add_argument('--sh', type=int, default=3); p.add_argument('--grow', type=float, default=1.05); p.add_argument('--init', type=float, default=.5); p.add_argument('--visible', action='store_true'); p.add_argument('--block', action='store_true', help='hide whole stretches of the walk for scoring'); p.add_argument('--solid', type=float, default=0); p.add_argument('--smooth', type=float, default=0); p.add_argument('--expo', action='store_true'); p.add_argument('--depth', type=float, default=0); p.add_argument('--clear', type=float, default=0, help='empty radius around every camera, share of room size'); p.add_argument('--maxscale', type=float, default=0); p.add_argument('--no-grow', action='store_true'); o = p.parse_args()
D, OUT = Path(o.data), Path(o.out); OUT.mkdir(parents=True, exist_ok=True); torch.manual_seed(0); rng = np.random.default_rng(0); dev = 'cuda'

scene = np.load(D / 'scene.npz', allow_pickle=False)          # names, w2c (N,4,4), K (3,3), xyz, rgb
names, w2c, K0, xyz, rgb = [str(n) for n in scene['names']], scene['w2c'].astype(np.float32), scene['K'].astype(np.float32), scene['xyz'].astype(np.float32), scene['rgb']
jpg = [np.frombuffer((D / 'images' / n).read_bytes(), np.uint8) for n in names]; pool = ThreadPoolExecutor(6); cv2.setNumThreads(1)
decode = lambda i: torch.from_numpy(cv2.cvtColor(cv2.imdecode(jpg[i], cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB))
H, W = [min(decode(i).shape[k] for i in sorted({0, len(names) // 2, len(names) - 1} | {next((j for j, n in enumerate(names) if n.startswith(p)), 0) for p in ('a/', 'b/')})) for k in (0, 1)]; _dec = decode; decode = lambda i: _dec(i)[:H, :W].contiguous(); test = [i for i in range(len(names)) if (i % 150 in range(60, 75) if o.block else i % 8 == 0)]; hid = set(test); train = [i for i in range(len(names)) if i not in hid]
V = torch.from_numpy(w2c).to(dev); K = torch.from_numpy(K0 if K0.ndim == 3 else np.repeat(K0[None], len(names), 0)).to(dev)
C = np.linalg.inv(w2c)[:, :3, 3]; extent = float(np.median(np.linalg.norm(C - np.median(C, 0), axis=1))) * 2
print(f'{len(train)} training and {len(test)} test photos, {W}x{H}, {len(xyz)} points, extent {extent:.2f}', flush=True)

d = cKDTree(xyz).query(xyz, k=4)[0][:, 1:].mean(1).clip(1e-6, np.inf); d = np.minimum(d, np.percentile(d, 99))
n = len(xyz); q = torch.rand(n, 4); P = torch.nn.ParameterDict({k: torch.nn.Parameter(v.float().to(dev)) for k, v in dict(
    means=torch.from_numpy(xyz), scales=torch.log(torch.from_numpy(d).float() * o.init)[:, None].repeat(1, 3), quats=F.normalize(q, dim=1), opacities=torch.logit(torch.full((n,), .5)),
    sh0=((torch.from_numpy(rgb).float() / 255 - .5) / .28209479177387814)[:, None], shN=torch.zeros(n, 15, 3)).items()})
LR = dict(means=o.lr_means * extent, scales=o.lr_scale, quats=1e-3, opacities=o.lr_opac, sh0=2e-3, shN=2e-3 / 20)
class VisibleAdam(torch.optim.Optimizer):
    """Adam that touches only the splats the current photo sees; the others keep their place and their history."""
    ids = None
    def __init__(self, groups, eps=1e-15): super().__init__(groups, dict(eps=eps))
    @torch.no_grad()
    def step(self):
        for g in self.param_groups:
            q = g['params'][0]; st = self.state[q]
            if not st: st['step'] = torch.tensor(0.); st['exp_avg'] = torch.zeros_like(q); st['exp_avg_sq'] = torch.zeros_like(q)
            st['step'] += 1; t = float(st['step']); j = VisibleAdam.ids; d = q.grad[j]
            m = st['exp_avg'][j].mul_(.9).add_(d, alpha=.1); v = st['exp_avg_sq'][j].mul_(.999).addcmul_(d, d, value=.001); st['exp_avg'][j] = m; st['exp_avg_sq'][j] = v
            q[j] -= g['lr'] * (m / (1 - .9 ** t)) / ((v / (1 - .999 ** t)).sqrt() + g['eps'])
opt = {k: (VisibleAdam if o.visible else torch.optim.Adam)([{'params': P[k], 'lr': LR[k], 'name': k}], eps=1e-15) for k in P}
class Strat(MCMCStrategy):
    def _add_new_gs(self, params, optimizers, binoms):
        from gsplat.strategy.ops import sample_add
        n = len(params['means']); k = max(0, min(self.cap_max, int(o.grow * n)) - n)
        if k: sample_add(params=params, optimizers=optimizers, state={}, n=k, binoms=binoms, min_opacity=self.min_opacity)
        return k
strat = Strat(cap_max=o.cap, noise_lr=o.noise / extent ** 2, refine_start_iter=500, refine_stop_iter=int(o.steps * .7), refine_every=100); st = strat.initialize_state()
win = torch.tensor([math.exp(-(i - 5) ** 2 / 4.5) for i in range(11)], device=dev); win = win / win.sum(); kx, ky = win.view(1, 1, 1, 11).repeat(3, 1, 1, 1), win.view(1, 1, 11, 1).repeat(3, 1, 1, 1)
blur = lambda x: F.conv2d(F.conv2d(x, kx, groups=3), ky, groups=3)
def ssim(a, b):
    a, b = a.permute(2, 0, 1)[None], b.permute(2, 0, 1)[None]; ma, mb = blur(a), blur(b); va, vb, c = blur(a * a) - ma * ma, blur(b * b) - mb * mb, blur(a * b) - ma * mb
    return (((2 * ma * mb + 1e-4) * (2 * c + 9e-4)) / ((ma * ma + mb * mb + 1e-4) * (va + vb + 9e-4))).mean()
def render(i, deg, depth=False):
    r, a, info = rasterization(P['means'], P['quats'], torch.exp(P['scales']), torch.sigmoid(P['opacities']), torch.cat([P['sh0'], P['shN']], 1), V[i:i + 1], K[i:i + 1], W, H, sh_degree=deg, packed=True, near_plane=.01, far_plane=1e10, render_mode='RGB+ED' if depth else 'RGB')
    info['alpha'] = a[0]; return (r[0][..., :3], info) if not depth else (r[0][..., :3], {**info, 'depth': r[0][..., 3]})
gt = lambda i, im=None: (decode(i) if im is None else im).to(dev).float() / 255
@torch.no_grad()
def score(save=None, lp=None):
    R = []
    for i in test:
        r = render(i, o.sh)[0].clamp(0, 1); g = gt(i); m = [float(-10 * torch.log10(((r - g) ** 2).mean())), float(ssim(r, g))]
        if lp: m.append(float(lp(r.permute(2, 0, 1)[None], g.permute(2, 0, 1)[None])))
        if save: cv2.imwrite(str(save / names[i].replace('/', '_')), cv2.cvtColor((torch.cat([g, r], 1).cpu().numpy() * 255 + .5).astype(np.uint8), cv2.COLOR_RGB2BGR))
        R.append(m)
    return np.array(R)
E = torch.nn.Parameter(torch.eye(3, 4, device=dev).repeat(len(names), 1, 1)); eo = torch.optim.Adam([E], lr=1e-3); eye34 = torch.eye(3, 4, device=dev); tr_ids = torch.tensor(train, device=dev)
camtree = cKDTree(C)
def tidy():
    """Nothing can float where the phone physically was; no splat may be bigger than a piece of wall."""
    from gsplat.strategy.ops import remove
    with torch.no_grad():
        if o.maxscale: P['scales'].clamp_(max=math.log(o.maxscale * extent))
        if o.clear:
            d = camtree.query(P['means'].detach().cpu().numpy(), k=1, workers=8)[0]; m = torch.from_numpy(d < o.clear * extent).to(dev)
            if m.any(): remove(params=P, optimizers=opt, state={}, mask=m)
MONO = torch.from_numpy(np.load(D / 'mono.npy')) if o.depth else None
t0 = time.time(); order = []; run = []; ahead = []
for step in range(o.stop or o.steps):
    while len(ahead) < 16:
        if not order: order = rng.permutation(train).tolist()
        j = order.pop(); ahead.append((j, pool.submit(decode, j)))
    i, im = ahead.pop(0); f = step / o.steps
    for g in opt['means'].param_groups: g['lr'] = LR['means'] * (1 / 20) ** f
    for g in opt['scales'].param_groups: g['lr'] = LR['scales'] * .6 ** f
    sm = (o.smooth > 0 and step > 2000 and step % 4 == 0) or (o.depth > 0 and step > 500 and step % 2 == 0); r, info = render(i, min(o.sh, step // 1000), sm); g = gt(i, im.result())
    if o.expo: Ei = E[i] - (E[tr_ids].mean(0).detach() - eye34); r = r @ Ei[:, :3].T + Ei[:, 3]  # the average photo keeps its own brightness
    l1 = (r - g).abs().mean()
    loss = .8 * l1 + .2 * (1 - ssim(r, g)) + o.reg * torch.sigmoid(P['opacities']).mean() + o.reg * torch.exp(P['scales']).mean() / extent
    if o.solid: loss = loss + o.solid * (1 - info['alpha']).mean()
    if o.expo: loss = loss + .05 * ((E[i] - torch.eye(3, 4, device=dev)) ** 2).sum()
    if sm and o.depth:  # shape must agree with the estimated depth, over the whole picture and in patches
        iv = F.interpolate((1 / info['depth'].clamp_min(.01 * extent))[None, None], (225, 400), mode='area'); mo = MONO[i][None, None].to(dev).float()
        def corr(a, b, dim): a = a - a.mean(dim, keepdim=True); b = b - b.mean(dim, keepdim=True); return (a * b).mean(dim) / (a.pow(2).mean(dim).sqrt() * b.pow(2).mean(dim).sqrt() + 1e-4 * (1 + b.pow(2).mean(dim).sqrt()))
        oy, ox = int(rng.integers(0, 25)), int(rng.integers(0, 40)); ua, ub = (F.unfold(q[..., oy:oy + 200, ox:ox + 360], 40, stride=40)[0] for q in (iv / iv.detach().mean(), mo)); wt = (ub.std(0) > .03).float()
        loss = loss + o.depth * (1 - corr(iv.flatten(), mo.flatten(), 0)) + o.depth * ((1 - corr(ua, ub, 0)) * wt).mean()
    if sm and o.smooth:  # plain areas of the photo should be flat: penalise bending of 1/depth where the picture has no detail
        z = 1 / info['depth'].clamp_min(.02 * extent); z = z / z.detach().mean(); q = F.avg_pool2d(g.mean(-1)[None, None], 5, 1, 2)[0, 0]
        wx = torch.exp(-40 * (q[:, 2:] - q[:, :-2]).abs()); wy = torch.exp(-40 * (q[2:] - q[:-2]).abs())
        loss = loss + 4 * o.smooth * (((z[:, 2:] - 2 * z[:, 1:-1] + z[:, :-2]).abs() * wx).clamp(max=.1).mean() + ((z[2:] - 2 * z[1:-1] + z[:-2]).abs() * wy).clamp(max=.1).mean())
    loss.backward(); run.append(float(-10 * torch.log10(((r.detach() - g) ** 2).mean())) if step % 10 == 0 else None)
    if o.visible: VisibleAdam.ids = info['gaussian_ids'].unique()
    for a in opt.values(): a.step(); a.zero_grad(set_to_none=True)
    if not o.no_grow: strat.step_post_backward(P, opt, st, step, info, lr=opt['means'].param_groups[0]['lr'])
    if o.expo: eo.step(); eo.zero_grad(set_to_none=True)
    if (o.clear or o.maxscale) and step > 600 and step % 500 == 50: tidy()
    if (step + 1) % 1000 == 0:
        v = [x for x in run[-1000:] if x is not None]; msg = f'step {step + 1} train {np.mean(v):.2f} splats {len(P["means"])} faint {float((torch.sigmoid(P["opacities"]) < .1).float().mean()):.2f} {torch.cuda.max_memory_allocated() / 2**30:.1f} GB {(time.time() - t0) / 60:.1f} min'
        if (step + 1) % 5000 == 0 or step + 1 in (2000, 3000): msg += f' | UNSEEN {score().mean(0).round(3).tolist()}'
        print(msg, flush=True)
        if not np.isfinite(v).all(): sys.exit('training diverged')
def save_ply(f):
    with torch.no_grad():
        c = torch.cat([P['means'], torch.zeros_like(P['means']), P['sh0'][:, 0], P['shN'].transpose(1, 2).reshape(len(P['means']), -1), P['opacities'][:, None], P['scales'], F.normalize(P['quats'], dim=1)], 1).cpu().numpy().astype('<f4')
    cols = ['x', 'y', 'z', 'nx', 'ny', 'nz'] + [f'f_dc_{i}' for i in range(3)] + [f'f_rest_{i}' for i in range(45)] + ['opacity'] + [f'scale_{i}' for i in range(3)] + [f'rot_{i}' for i in range(4)]
    with open(f, 'wb') as h: h.write(('ply\nformat binary_little_endian 1.0\ncomment Vertical Axis: z\n' + f'element vertex {len(c)}\n' + ''.join(f'property float {k}\n' for k in cols) + 'end_header\n').encode()); c.tofile(h)
if not o.stop:
    tidy(); save_ply(OUT / 'splat.ply'); (OUT / 'renders').mkdir(exist_ok=True)
    try:
        from torchmetrics.image.lpip import LearnedPerceptualImagePatchSimilarity as L; lp = L(normalize=True).to(dev)
    except Exception as e: print('no LPIPS:', e); lp = None
    R = score(OUT / 'renders', lp); m = R.mean(0); (OUT / 'eval.json').write_text(json.dumps({'results': {'psnr': m[0], 'ssim': m[1], 'lpips': m[2] if lp else 0}, 'worst': sorted(R[:, 0].round(1).tolist())[:15], 'minutes': (time.time() - t0) / 60}))
    print('DONE', m.round(3).tolist(), flush=True)
