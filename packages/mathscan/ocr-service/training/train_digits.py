"""Train the digit CNN on MNIST plus a synthetic reject class, export ONNX.

Usage: python train_digits.py <mnist_dir> <out.onnx> [epochs]
Needs torch, torchvision, onnx (not needed at runtime).
"""
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torchvision.datasets import MNIST

torch.manual_seed(7)
torch.set_num_threads(4)
data_dir, out, epochs = sys.argv[1], Path(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 5

tr, te = MNIST(data_dir, train=True, download=True), MNIST(data_dir, train=False, download=True)
X, Y = tr.data.float()[:, None] / 255, tr.targets
Xt, Yt = te.data.float()[:, None] / 255, te.targets
Xv, Yv, X, Y = X[55000:], Y[55000:], X[:55000], Y[:55000]


def warp(x):
    n = len(x)
    a = (torch.rand(n) - 0.5) * 0.5
    sx, sy = 1 + (torch.rand(n) - 0.5) * 0.3, 1 + (torch.rand(n) - 0.5) * 0.3
    sh = (torch.rand(n) - 0.5) * 0.4
    t = torch.zeros(n, 2, 3)
    t[:, 0, 0], t[:, 0, 1] = torch.cos(a) * sx, -torch.sin(a) + sh
    t[:, 1, 0], t[:, 1, 1] = torch.sin(a), torch.cos(a) * sy
    t[:, :, 2] = (torch.rand(n, 2) - 0.5) * 0.2
    x = F.grid_sample(x, F.affine_grid(t, x.shape, align_corners=False), align_corners=False)
    # pen thickness: some thicker (marker), some thinner (sharp pencil)
    r = torch.rand(n)
    thick, thin = F.max_pool2d(x, 3, 1, 1), -F.max_pool2d(-x, 2, 1, 0)
    thin = F.pad(thin, (0, 1, 0, 1))
    x = torch.where((r < 0.2)[:, None, None, None], thick, x)
    return torch.where((r > 0.85)[:, None, None, None], 0.5 * thin + 0.5 * x, x).clamp(0, 1)


def rejects(x):
    """Crossed-out digits, overwritten digits and scribbles."""
    n = len(x)
    yy, xx = torch.meshgrid(torch.arange(28.0), torch.arange(28.0), indexing="ij")

    def stroke():
        p, q = torch.rand(n, 2) * 10 + 2, torch.rand(n, 2) * 10 + 16
        flip = torch.rand(n) < 0.5
        p[flip, 1], q[flip, 1] = q[flip, 1].clone(), p[flip, 1].clone()
        d = q - p
        dist = ((xx[None] - p[:, 0, None, None]) * d[:, 1, None, None] - (yy[None] - p[:, 1, None, None]) * d[:, 0, None, None]).abs() / d.norm(dim=1)[:, None, None]
        inside = (xx[None] >= p[:, 0, None, None]) & (xx[None] <= q[:, 0, None, None])
        return ((1.6 - dist).clamp(0, 1) * inside)[:, None]

    kind = torch.randint(0, 3, (n,))[:, None, None, None]
    crossed = torch.max(torch.max(x, stroke()), stroke())
    over = torch.max(x, warp(x[torch.randperm(n)]))
    crossed2 = torch.max(crossed, stroke())
    scrib = torch.max(torch.max(stroke(), stroke()), torch.max(stroke(), stroke()))
    return torch.where(kind == 0, crossed2, torch.where(kind == 1, torch.max(over, stroke()), scrib))


net = nn.Sequential(
    nn.Conv2d(1, 24, 3, padding=1), nn.BatchNorm2d(24), nn.ReLU(), nn.Conv2d(24, 24, 3, padding=1), nn.BatchNorm2d(24), nn.ReLU(), nn.MaxPool2d(2),
    nn.Conv2d(24, 48, 3, padding=1), nn.BatchNorm2d(48), nn.ReLU(), nn.Conv2d(48, 48, 3, padding=1), nn.BatchNorm2d(48), nn.ReLU(), nn.MaxPool2d(2),
    nn.Flatten(), nn.Dropout(0.3), nn.Linear(48 * 49, 96), nn.ReLU(), nn.Dropout(0.3), nn.Linear(96, 11),
)
B, steps = 256, len(X) // 256
opt = torch.optim.AdamW(net.parameters(), 1e-3)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, 4e-3, total_steps=steps * epochs)
for ep in range(epochs):
    net.train()
    perm = torch.randperm(len(X))
    for i in range(steps):
        idx = perm[i * B : (i + 1) * B]
        xb = warp(X[idx])
        rb = rejects(warp(X[idx[:40]]))
        loss = F.cross_entropy(net(torch.cat([xb, rb])), torch.cat([Y[idx], torch.full((40,), 10)]))
        opt.zero_grad(); loss.backward(); opt.step(); sched.step()
    net.eval()
    with torch.no_grad():
        print(f"epoch {ep + 1} val acc {(net(Xv).argmax(1) == Yv).float().mean():.4f}", flush=True)

with torch.no_grad():  # temperature fitted on augmented validation data
    lv = torch.cat([net(warp(Xv)), net(rejects(Xv[:800]))]); yv = torch.cat([Yv, torch.full((800,), 10)])
    temps = np.linspace(0.6, 3, 49)
    T = float(temps[np.argmin([F.cross_entropy(lv / t, yv).item() for t in temps])])
    lt = net(Xt) / T; p = lt.softmax(1); c, k = p.max(1)
    rj = net(rejects(Xt)).argmax(1)
    print(f"T={T:.2f} test acc {(k == Yt).float().mean():.4f}")
    for th in (0.9, 0.95, 0.99):
        m = (c >= th) & (k < 10)
        print(f"  conf>={th}: coverage {m.float().mean():.4f} error-in-accepted {(k[m] != Yt[m]).float().mean():.5f}")
    print(f"  reject recall {(rj == 10).float().mean():.4f}")


class Export(nn.Module):
    def __init__(self):
        super().__init__()
        self.net = net  # registered, so weights are exported as initialisers

    def forward(self, x):
        return (self.net(x) / T).softmax(1)


out.parent.mkdir(parents=True, exist_ok=True)
net.eval()
torch.save(net.state_dict(), out.with_suffix(".pt"))
torch.onnx.export(Export().eval(), (torch.zeros(1, 1, 28, 28),), str(out), input_names=["x"], output_names=["p"], opset_version=17, dynamo=False)
print("saved", out, out.stat().st_size)
