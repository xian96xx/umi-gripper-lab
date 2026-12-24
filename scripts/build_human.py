"""Generate the skinned human used by the Capture Designer: assets/human/human_model.json + web/human_data.js.

Nothing is downloaded or copied. Segment lengths follow the body-segment table of Drillis & Contini (1966),
as reprinted in Winter, "Biomechanics and Motor Control of Human Movement". The surface is modelled here as
signed distance functions and meshed with surface nets.

Body frame of the bind pose: x forward, y left, z up, metres, stature 1.72 m, arms 40 degrees from the body.
"""
from __future__ import annotations

import base64
import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from umi_gripper_lab.paths import ROOT  # noqa: E402

H = 1.72
# Fractions of stature.
TABLE = {
    "ankle_height": 0.039, "knee_height": 0.285, "hip_height": 0.530, "shoulder_height": 0.818,
    "upper_arm": 0.186, "forearm": 0.146, "hand": 0.108, "thigh": 0.245, "shank": 0.246,
    "foot_length": 0.152, "eye_height": 0.936, "chin_height": 0.870,
}
PARTS = ["trousers", "shirt", "skin", "hat", "gloves", "shoes", "visor", "vest"]   # the last two are optional clothing
SEGMENTS = ["head", "chest", "pelvis", "upperarm_l", "upperarm_r", "forearm_l", "forearm_r", "hand_l", "hand_r",
            "thigh_l", "thigh_r", "shank_l", "shank_r", "foot_l", "foot_r"]
SAMPLES = {"head": 20, "chest": 30, "pelvis": 20, "upperarm": 12, "forearm": 12, "hand": 28, "thigh": 18, "shank": 16, "foot": 8}

A = np.array
unit = lambda v: np.asarray(v, float) / np.linalg.norm(v)  # noqa: E731
smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0.0, 1.0))  # noqa: E731


def side(v, s):
    """Mirror a left-hand point to side s (+1 left, -1 right)."""
    return A([v[0], v[1] * s, v[2]], float)


# ---------------------------------------------------------------- skeleton (bind pose)
T = {k: v * H for k, v in TABLE.items()}
ARM = A([0.0, math.sin(math.radians(40)), -math.cos(math.radians(40))])
FORE = unit(ARM + A([0.10, 0, 0]))                       # slight elbow bend, so the bend axis is defined
SHO = A([-0.012, 0.108 * H, T["shoulder_height"] - 0.028])   # joint centre, a little below the acromion in the table
ELB = SHO + ARM * T["upper_arm"]
WRI = ELB + FORE * T["forearm"]
PALM_N = unit(A([0.0, -math.cos(math.radians(40)), -math.sin(math.radians(40))]))
PALM_N = unit(PALM_N - FORE * float(PALM_N @ FORE))      # palm faces the thigh
ACROSS = np.cross(FORE, PALM_N) * -1                     # towards the index finger (forward)
if ACROSS[0] < 0:
    ACROSS = -ACROSS
HIP = A([0.0, 0.052 * H, T["hip_height"]])
KNEE = A([0.006, 0.054 * H, T["knee_height"]])
ANK = A([-0.012, 0.055 * H, T["ankle_height"]])
BALL = A([0.105, 0.055 * H, 0.018])
KNUCKLE = WRI + FORE * 0.098
MIDFINGER = KNUCKLE + FORE * 0.040
THUMB = WRI + FORE * 0.030 + ACROSS * 0.036

JOINTS: list[tuple[str, str | None, np.ndarray]] = [
    ("pelvis", None, A([0.0, 0.0, 0.545 * H])),
    ("lumbar", "pelvis", A([-0.004, 0.0, 0.605 * H])),
    ("chest", "lumbar", A([-0.008, 0.0, 0.690 * H])),
    ("neck", "chest", A([-0.012, 0.0, 0.832 * H])),
    ("head", "neck", A([0.002, 0.0, 0.880 * H])),
]
for tag, s in (("l", 1), ("r", -1)):
    JOINTS += [
        (f"clav_{tag}", "chest", side([0.0, 0.028, 0.812 * H], s)),
        (f"upperarm_{tag}", f"clav_{tag}", side(SHO, s)),
        (f"forearm_{tag}", f"upperarm_{tag}", side(ELB, s)),
        (f"hand_{tag}", f"forearm_{tag}", side(WRI, s)),
        (f"finger1_{tag}", f"hand_{tag}", side(KNUCKLE, s)),
        (f"finger2_{tag}", f"finger1_{tag}", side(MIDFINGER, s)),
        (f"thumb_{tag}", f"hand_{tag}", side(THUMB, s)),
        (f"thigh_{tag}", "pelvis", side(HIP, s)),
        (f"shank_{tag}", f"thigh_{tag}", side(KNEE, s)),
        (f"foot_{tag}", f"shank_{tag}", side(ANK, s)),
        (f"toe_{tag}", f"foot_{tag}", side(BALL, s)),
    ]
BONE = {n: i for i, (n, _, _) in enumerate(JOINTS)}


# ---------------------------------------------------------------- signed distances
def cone(p, a, b, ra, rb):
    """Round cone between two spheres."""
    a, b = A(a, float), A(b, float)
    ba = b - a
    l2 = float(ba @ ba)
    rr = ra - rb
    a2 = l2 - rr * rr
    pa = p - a
    y = pa @ ba
    z = y - l2
    x2 = np.sum((pa * l2 - ba * y[:, None]) ** 2, axis=1)
    y2, z2 = y * y * l2, z * z * l2
    k = np.sign(rr) * rr * rr * x2
    out = (np.sqrt(x2 * a2 / l2) + y * rr) / l2 - ra
    c1 = np.sign(z) * a2 * z2 > k
    c2 = np.sign(y) * a2 * y2 < k
    return np.where(c1, np.sqrt(x2 + z2) / l2 - rb, np.where(c2, np.sqrt(x2 + y2) / l2 - ra, out))


def ball(p, c, r):
    """Ellipsoid (bound, good near the surface)."""
    q = (p - A(c, float)) / A(r, float)
    k0 = np.linalg.norm(q, axis=1)
    k1 = np.linalg.norm(q / A(r, float), axis=1)
    return np.where(k0 < 1e-6, -min(r), k0 * (k0 - 1.0) / np.maximum(k1, 1e-9))


def slab(p, c, axes, half, r):
    q = np.abs((p - A(c, float)) @ np.stack(axes, axis=1)) - (A(half, float) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(axis=1), 0) - r


def blend(k, *ds):
    d = ds[0]
    for e in ds[1:]:
        h = np.maximum(k - np.abs(d - e), 0) / k
        d = np.minimum(d, e) - h * h * k * 0.25
    return d


def torso(p):
    return blend(
        0.07,
        ball(p, (-0.006, 0, 0.950), (0.115, 0.166, 0.120)),
        ball(p, (0.004, 0, 1.080), (0.106, 0.147, 0.150)),
        ball(p, (-0.002, 0, 1.240), (0.116, 0.158, 0.180)),
        cone(p, (-0.012, -0.120, 1.362), (-0.012, 0.120, 1.362), 0.060, 0.060),
        ball(p, (0.046, 0.066, 1.285), (0.060, 0.076, 0.072)),
        ball(p, (0.046, -0.066, 1.285), (0.060, 0.076, 0.072)),
    )


def neck_base(p):
    return blend(0.03, cone(p, (-0.014, 0, 1.40), (-0.008, 0, 1.470), 0.066, 0.058),
                 cone(p, (-0.014, 0.03, 1.462), (-0.012, 0.150, 1.388), 0.036, 0.046),
                 cone(p, (-0.014, -0.03, 1.462), (-0.012, -0.150, 1.388), 0.036, 0.046))


def arm(p, s):
    return blend(0.03, cone(p, side(SHO, s), side(SHO + ARM * 0.13, s), 0.056, 0.050),
                 cone(p, side(SHO + ARM * 0.13, s), side(ELB, s), 0.050, 0.043),
                 cone(p, side(ELB, s), side(ELB + FORE * 0.08, s), 0.043, 0.042),
                 cone(p, side(ELB + FORE * 0.08, s), side(WRI, s), 0.042, 0.034))


def leg(p, s):
    up, mid = HIP + A([0.0, 0.008, -0.02]), KNEE + A([-0.010, 0, -0.14])
    return blend(0.03, cone(p, side(up, s), side(KNEE, s), 0.088, 0.060), cone(p, side(KNEE, s), side(mid, s), 0.060, 0.059),
                 cone(p, side(mid, s), side(ANK + A([0, 0, 0.035]), s), 0.059, 0.049))


def hips(p):
    return blend(0.06, ball(p, (-0.006, 0, 0.950), (0.117, 0.170, 0.115)), ball(p, (-0.050, 0.070, 0.915), (0.078, 0.086, 0.090)),
                 ball(p, (-0.050, -0.070, 0.915), (0.078, 0.086, 0.090)), ball(p, (0.002, 0, 1.03), (0.100, 0.138, 0.07)))


def trousers(p):
    d = blend(0.05, hips(p), np.minimum(leg(p, 1), leg(p, -1)))
    return np.maximum(d, 0.052 - p[:, 2])


def shirt(p):
    body = blend(0.05, torso(p), neck_base(p), hips(p) - 0.004)
    d = blend(0.055, body, np.minimum(arm(p, 1), arm(p, -1))) - 0.007
    return np.maximum(np.maximum(d, 0.870 - p[:, 2]), p[:, 2] - 1.500 - 0.25 * (-0.012 - p[:, 0]))   # the hem is cut sharp in the viewer


def vest(p):
    """A closed shell; armholes, neckline and front opening are cut sharp in the viewer."""
    d = blend(0.05, torso(p), neck_base(p), hips(p) - 0.004) - 0.019
    return np.maximum(d, 0.880 - p[:, 2])


def head_skin(p):
    d = blend(0.035, ball(p, (0.004, 0, 1.622), (0.094, 0.075, 0.096)), ball(p, (0.030, 0, 1.566), (0.064, 0.059, 0.066)),
              ball(p, (0.062, 0, 1.527), (0.028, 0.030, 0.022)))
    d = blend(0.014, d, cone(p, (0.093, 0, 1.604), (0.108, 0, 1.576), 0.0085, 0.0125), ball(p, (0.082, 0, 1.628), (0.016, 0.048, 0.012)),
              ball(p, (0.088, 0, 1.548), (0.012, 0.024, 0.010)))
    ears = np.minimum(ball(p, (-0.004, 0.077, 1.590), (0.018, 0.010, 0.030)), ball(p, (-0.004, -0.077, 1.590), (0.018, 0.010, 0.030)))
    neck = cone(p, (-0.012, 0, 1.42), (-0.004, 0, 1.53), 0.057, 0.052)
    return np.maximum(blend(0.03, blend(0.010, d, ears), neck), 1.425 - p[:, 2])


def hat(p):
    d = ball(p, (-0.002, 0, 1.628), (0.108, 0.089, 0.104))
    brim = 1.628 - 0.30 * (p[:, 0] + 0.02) * -0.35 - p[:, 2]
    back = np.where(p[:, 0] < 0.0, 1.566 - p[:, 2], brim)      # hair / shell reaches lower at the back
    return np.maximum(d, np.minimum(np.maximum(brim, -10), np.maximum(back, (p[:, 0] + 0.012) * 0.8)))


def visor():
    """Curved peak: an upper and a lower sheet between the hat and an arc in front of it."""
    V, N, F = [], [], []
    na, nr = 13, 4
    for z, up in ((0.004, 1), (0.0, -1)):
        for i, a in enumerate(np.linspace(-1.12, 1.12, na)):
            inner = A([0.102 * math.cos(a), 0.085 * math.sin(a)])
            outer = A([0.040 + 0.128 * math.cos(a * 0.92), 0.086 * math.sin(a) / math.sin(1.12)])
            for j, r in enumerate(np.linspace(0, 1, nr)):
                x, y = inner + (outer - inner) * r
                V.append([x, y, 1.641 + z * (1 - 0.6 * r) - 0.020 * r - 0.9 * y * y])
                N.append(unit([0.25 * up, 0.35 * y / 0.08 * up, up]))
                if i and j:
                    c, base = len(V) - 1, [len(V) - 1, len(V) - 2, len(V) - 2 - nr, len(V) - 1 - nr]
                    F += [[c, base[2], base[1]], [c, base[3], base[2]]] if up > 0 else [[c, base[1], base[2]], [c, base[2], base[3]]]
    V, N, F = A(V), A(N), A(F)
    if float(np.sum(np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]) * N[F[:, 0]])) < 0:
        F = F[:, ::-1]
    return V, F, N


def palm(p, s):
    ax = (side(FORE, s), side(ACROSS, s), side(PALM_N, s))
    d = slab(p, side(WRI + FORE * 0.055 - PALM_N * 0.001, s), ax, (0.050, 0.042, 0.0165), 0.0150)
    thumb_base = cone(p, side(WRI + FORE * 0.018 + ACROSS * 0.012, s), side(THUMB, s), 0.018, 0.0150)
    cuff = cone(p, side(WRI - FORE * 0.066, s), side(WRI + FORE * 0.012, s), 0.0545, 0.034)      # its edge is cut sharp in the viewer
    return blend(0.018, blend(0.015, d, thumb_base), np.maximum(cuff, -((p - side(WRI - FORE * 0.066, s)) @ side(FORE, s))))


def shoe(p, s):
    q = p.copy()
    q[:, 1] = q[:, 1] * s - ANK[1]
    d = blend(0.03, ball(q, (-0.036, 0, 0.044), (0.050, 0.037, 0.050)), ball(q, (0.050, 0.002, 0.040), (0.090, 0.043, 0.040)),
              ball(q, (0.122, 0.0, 0.030), (0.064, 0.043, 0.032)), cone(q, (-0.018, 0, 0.055), (-0.014, 0, 0.100), 0.044, 0.041))
    return np.maximum(np.maximum(d, -q[:, 2] + 0.001), q[:, 2] - 0.112)


# ---------------------------------------------------------------- meshing
def surface_nets(fn, lo, hi, h, relax=2):
    lo, hi = A(lo, float), A(hi, float)
    n = np.ceil((hi - lo) / h).astype(int) + 1
    axes = [lo[i] + h * np.arange(n[i]) for i in range(3)]
    P = np.stack(np.meshgrid(*axes, indexing="ij"), axis=-1).reshape(-1, 3)
    F = fn(P).reshape(n)
    F = np.where(np.abs(F) < 1e-9, 1e-9, F)
    acc, cnt = np.zeros((*(n - 1), 3)), np.zeros(n - 1)
    cut = [slice(0, -1), slice(1, None)]
    for ax in range(3):
        o1, o2 = [i for i in range(3) if i != ax]
        for a in (0, 1):
            for b in (0, 1):
                s0 = [None] * 3
                s0[ax], s0[o1], s0[o2] = cut[0], cut[a], cut[b]
                s1 = list(s0)
                s1[ax] = cut[1]
                f0, f1 = F[tuple(s0)], F[tuple(s1)]
                hit = (f0 < 0) != (f1 < 0)
                pos = np.zeros((*hit.shape, 3))
                pos[..., ax] = np.where(hit, f0 / np.where(hit, f0 - f1, 1), 0)
                pos[..., o1], pos[..., o2] = a, b
                acc += pos * hit[..., None]
                cnt += hit
    sel = cnt > 0
    ids = -np.ones(n - 1, int)
    ids[sel] = np.arange(sel.sum())
    V = lo + h * (np.argwhere(sel) + acc[sel] / cnt[sel][:, None])
    quads = []
    for ax in range(3):
        u, v = (ax + 1) % 3, (ax + 2) % 3
        s0, s1 = [slice(None)] * 3, [slice(None)] * 3
        s0[ax], s1[ax] = slice(0, -1), slice(1, None)
        f0, f1 = F[tuple(s0)], F[tuple(s1)]
        e = np.argwhere((f0 < 0) != (f1 < 0))
        e = e[(e[:, u] > 0) & (e[:, v] > 0) & (e[:, u] < n[u] - 1) & (e[:, v] < n[v] - 1)]
        c = []
        for du, dv in ((-1, -1), (0, -1), (0, 0), (-1, 0)):
            q = e.copy()
            q[:, u] += du
            q[:, v] += dv
            c.append(ids[tuple(q.T)])
        q = np.stack(c, axis=1)
        out = f0[tuple(e.T)] < 0
        q[~out] = q[~out][:, ::-1]
        quads.append(q)
    Q = np.concatenate(quads)
    d1 = np.linalg.norm(V[Q[:, 0]] - V[Q[:, 2]], axis=1)
    d2 = np.linalg.norm(V[Q[:, 1]] - V[Q[:, 3]], axis=1)
    tri = np.where((d1 <= d2)[:, None], Q[:, [0, 1, 2, 0, 2, 3]], Q[:, [0, 1, 3, 1, 2, 3]]).reshape(-1, 3)
    for _ in range(relax):
        s, c = np.zeros_like(V), np.zeros(len(V))
        for a, b in ((0, 1), (1, 2), (2, 0)):
            np.add.at(s, tri[:, a], V[tri[:, b]])
            np.add.at(s, tri[:, b], V[tri[:, a]])
            np.add.at(c, tri[:, a], 1)
            np.add.at(c, tri[:, b], 1)
        V = V + 0.5 * (s / c[:, None] - V)
        for _ in range(3):
            g, d = gradient(fn, V), fn(V)
            V = V - np.clip(d, -h / 2, h / 2)[:, None] * g
    return V, tri, gradient(fn, V)


def gradient(fn, V, e=6e-4):
    g = np.stack([fn(V + e * np.eye(3)[i]) - fn(V - e * np.eye(3)[i]) for i in range(3)], axis=1)
    return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def tube(a, b, ra, rb, across, n_ring=5, n_side=7):
    """Finger: rings along a-b plus a round tip."""
    d = unit(b - a)
    u = unit(across - d * float(across @ d))
    w = np.cross(d, u)
    L = np.linalg.norm(b - a)
    ang = np.linspace(0, 2 * math.pi, n_side, endpoint=False)
    dirs = np.outer(np.cos(ang), u) + np.outer(np.sin(ang), w)
    V, N = [], []
    stations = [(t * L, ra + (rb - ra) * t, 0.0) for t in np.linspace(0, 1, n_ring)] + [(L + rb * math.sin(q), rb * math.cos(q), q) for q in (0.55, 1.05)]
    for s, r, q in stations:
        V.append(a + d * s + dirs * r)
        N.append(dirs * math.cos(q) + d * math.sin(q))
    V.append((a + d * (L + rb))[None])
    N.append(d[None])
    F = []
    m = len(stations)
    for i in range(m - 1):
        for j in range(n_side):
            k = (j + 1) % n_side
            F += [[i * n_side + j, i * n_side + k, (i + 1) * n_side + k], [i * n_side + j, (i + 1) * n_side + k, (i + 1) * n_side + j]]
    tip = m * n_side
    F += [[(m - 1) * n_side + j, (m - 1) * n_side + (j + 1) % n_side, tip] for j in range(n_side)]
    V, N, F = np.concatenate(V), np.concatenate(N), A(F)
    c = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    if float(np.sum(c * N[F[:, 0]])) < 0:
        F = F[:, ::-1]
    return V, F, N


# ---------------------------------------------------------------- skinning
def trunk_weights(V, W, share):
    x, y, z = V.T
    lum, che = smooth(0.985, 1.095, z), smooth(1.125, 1.245, z)
    nek = smooth(1.400, 1.450, z) * (1 - smooth(0.055, 0.095, np.abs(y)))
    cla = smooth(0.045, 0.135, np.abs(y)) * smooth(1.27, 1.37, z)
    W[:, BONE["pelvis"]] += share * (1 - lum)
    W[:, BONE["lumbar"]] += share * lum * (1 - che)
    W[:, BONE["neck"]] += share * che * nek
    rest = share * che * (1 - nek)
    W[:, BONE["chest"]] += rest * (1 - cla)
    for tag, s in (("l", 1), ("r", -1)):
        W[:, BONE[f"clav_{tag}"]] += rest * cla * (y * s > 0)


def weights(part, V, s=0):
    W = np.zeros((len(V), len(JOINTS)))
    x, y, z = V.T
    one = np.ones(len(V))
    if part in ("shirt", "vest"):
        share = one.copy()
        if part == "shirt":
            for tag, sg in (("l", 1), ("r", -1)):
                along = (V - side(SHO, sg)) @ side(ARM, sg)
                near = smooth(-0.030, 0.030, np.minimum(torso(V), neck_base(V)) - arm(V, sg)) * smooth(-0.030, 0.055, along)
                near *= (y * sg > 0)
                fore = smooth(-0.035, 0.035, (V - side(ELB, sg)) @ side(unit(ARM + FORE), sg))
                W[:, BONE[f"upperarm_{tag}"]] += near * (1 - fore)
                W[:, BONE[f"forearm_{tag}"]] += near * fore
                share -= near
        trunk_weights(V, W, share)
    elif part == "trousers":
        legw = smooth(0.985, 0.855, z + 0.10 * np.clip(x, -0.1, 0.1))
        shank = smooth(0.530, 0.452, z)
        for tag, sg in (("l", 1), ("r", -1)):
            m = (y * sg > 0) * legw
            W[:, BONE[f"thigh_{tag}"]] += m * (1 - shank)
            W[:, BONE[f"shank_{tag}"]] += m * shank
        trunk_weights(V, W, 1 - legw)
    elif part == "skin":
        hd = smooth(1.480, 1.530, z)
        W[:, BONE["head"]], W[:, BONE["neck"]] = hd, 1 - hd
    elif part in ("hat", "visor"):
        W[:, BONE["head"]] = 1
    elif part == "shoes":
        tag = "l" if s > 0 else "r"
        toe = smooth(BALL[0] - 0.022, BALL[0] + 0.018, x)
        top = smooth(0.080, 0.112, z) * 0.6
        W[:, BONE[f"toe_{tag}"]] = toe * (1 - top)
        W[:, BONE[f"shank_{tag}"]] = top
        W[:, BONE[f"foot_{tag}"]] = (1 - toe) * (1 - top)
    elif part == "gloves":
        tag = "l" if s > 0 else "r"
        hand = smooth(-0.022, 0.014, (V - side(WRI, s)) @ side(FORE, s))
        W[:, BONE[f"hand_{tag}"]], W[:, BONE[f"forearm_{tag}"]] = hand, 1 - hand
    return W


def fingers(s):
    """Four fingers and a thumb, each skinned to the knuckle and middle joint."""
    tag = "l" if s > 0 else "r"
    out = []
    for off, length, r in ((0.031, 0.074, 0.0098), (0.0105, 0.082, 0.0102), (-0.0105, 0.076, 0.0098), (-0.030, 0.060, 0.0088)):
        a = WRI + FORE * 0.092 + ACROSS * off
        V, F, N = tube(side(a, s), side(a + FORE * length + ACROSS * off * 0.10, s), r, r * 0.84, side(ACROSS, s))
        W = np.zeros((len(V), len(JOINTS)))
        t = (V - side(KNUCKLE, s)) @ side(FORE, s)
        f1, f2 = smooth(-0.006, 0.010, t), smooth(0.030, 0.050, t)
        W[:, BONE[f"hand_{tag}"]], W[:, BONE[f"finger1_{tag}"]], W[:, BONE[f"finger2_{tag}"]] = 1 - f1, f1 * (1 - f2), f1 * f2
        out.append((V, F, N, W))
    d = unit(FORE * 0.80 + ACROSS * 0.55 + PALM_N * 0.22)
    V, F, N = tube(side(THUMB - d * 0.012, s), side(THUMB + d * 0.056, s), 0.0128, 0.0100, side(PALM_N, s))
    W = np.zeros((len(V), len(JOINTS)))
    t = smooth(-0.006, 0.012, (V - side(THUMB, s)) @ side(d, s))
    W[:, BONE[f"hand_{tag}"]], W[:, BONE[f"thumb_{tag}"]] = 1 - t, t
    out.append((V, F, N, W))
    return out


# ---------------------------------------------------------------- assembly
def build() -> dict:
    chunks: list[tuple[str, np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = []

    def add(part, V, F, N, W):
        chunks.append((part, V, F, N, W))

    for part, fn, lo, hi, h in (
        ("trousers", trousers, (-0.17, -0.22, 0.03), (0.16, 0.22, 1.12), 0.027),
        ("shirt", shirt, (-0.18, -0.62, 0.82), (0.18, 0.62, 1.54), 0.026),
        ("skin", head_skin, (-0.13, -0.11, 1.40), (0.14, 0.11, 1.75), 0.0135),
        ("hat", hat, (-0.13, -0.11, 1.54), (0.13, 0.11, 1.75), 0.0165),
        ("vest", vest, (-0.19, -0.26, 0.83), (0.20, 0.26, 1.56), 0.024),
    ):
        V, F, N = surface_nets(fn, lo, hi, h)
        add(part, V, F, N, weights(part, V))
    V, F, N = visor()
    add("visor", V, F, N, weights("visor", V))
    for s in (1, -1):
        c = side(WRI + FORE * 0.03, s)
        V, F, N = surface_nets(lambda p, s=s: palm(p, s), c - 0.115, c + 0.115, 0.0105)
        add("gloves", V, F, N, weights("gloves", V, s))
        for V, F, N, W in fingers(s):
            add("gloves", V, F, N, W)
        c = side(ANK, s)
        V, F, N = surface_nets(lambda p, s=s: shoe(p, s), (c[0] - 0.12, c[1] - 0.07, -0.02), (c[0] + 0.24, c[1] + 0.07, 0.14), 0.0175)
        add("shoes", V, F, N, weights("shoes", V, s))

    chunks.sort(key=lambda c: PARTS.index(c[0]))
    V, F, N, W, part = [], [], [], [], []
    base = 0
    for name, v, f, n, w in chunks:
        V.append(v); F.append(f + base); N.append(n); W.append(w); part.append(np.full(len(v), PARTS.index(name)))  # noqa: E702
        base += len(v)
    V, F, N, W, part = np.concatenate(V), np.concatenate(F), np.concatenate(N), np.concatenate(W), np.concatenate(part)
    top = np.argsort(-W, axis=1)[:, :4]
    tw = np.take_along_axis(W, top, axis=1)
    tw = tw / tw.sum(axis=1, keepdims=True)
    q = np.floor(tw * 255).astype(int)
    q[:, 0] += 255 - q.sum(axis=1)
    samples = pick_samples(V, F, N, W, part)
    b64 = lambda a, t: base64.b64encode(np.asarray(a).astype(t).tobytes()).decode("ascii")  # noqa: E731
    return {
        "schema": "human/1", "origin": "Synthetic", "stature_m": H,
        "source_zh": "由 scripts/build_human.py 生成。各段长度取自 Drillis 和 Contini（1966）的人体比例表，表面用隐式曲面建模，不含任何第三方模型。",
        "proportions": TABLE, "parts": PARTS, "segments": SEGMENTS,
        "joints": [{"name": n, "parent": -1 if p is None else BONE[p], "p": np.round(j, 5).tolist()} for n, p, j in JOINTS],
        "bind": {"arm": np.round(ARM, 6).tolist(), "fore": np.round(FORE, 6).tolist(), "palm": np.round(PALM_N, 6).tolist(), "across": np.round(ACROSS, 6).tolist()},
        "capsules": capsules(), "samples": samples,
        "mesh": {"vertices": len(V), "triangles": len(F), "position_unit_m": 6e-5, "position": b64(np.round(V / 6e-5), "<i2"), "normal": b64(np.round(N * 127), "i1"),
                 "part": b64(part, "u1"), "bone": b64(top, "u1"), "weight": b64(q, "u1"), "index": b64(F, "<u2")},
    }


def capsules() -> list[dict]:
    """Occluders used by the ray engine. They sit about 1 cm inside the visible surface."""
    out = []

    def add(bone, seg, a, b, r):
        out.append({"bone": BONE[bone], "seg": SEGMENTS.index(seg), "a": np.round(a, 4).tolist(), "b": np.round(b, 4).tolist(), "r": r})
    for y in (0.066, -0.066):
        add("pelvis", "pelvis", (-0.012, y, 0.925), (-0.004, y * 0.9, 1.000), 0.096)
        add("lumbar", "pelvis", (0.002, y * 0.75, 1.045), (0.002, y * 0.75, 1.125), 0.082)
        add("chest", "chest", (0.0, y, 1.185), (-0.004, y * 1.05, 1.330), 0.092)
    add("chest", "chest", (-0.012, -0.130, 1.380), (-0.012, 0.130, 1.380), 0.052)
    add("neck", "head", (-0.010, 0, 1.430), (-0.004, 0, 1.530), 0.046)
    add("head", "head", (0.014, 0, 1.575), (0.000, 0, 1.640), 0.070)
    for tag, s in (("l", 1), ("r", -1)):
        add(f"upperarm_{tag}", f"upperarm_{tag}", side(SHO, s), side(ELB, s), 0.040)
        add(f"forearm_{tag}", f"forearm_{tag}", side(ELB, s), side(WRI, s), 0.032)
        for off in (0.020, -0.020):
            add(f"hand_{tag}", f"hand_{tag}", side(WRI + FORE * 0.015 + ACROSS * off, s), side(WRI + FORE * 0.090 + ACROSS * off, s), 0.0135)
        add(f"thigh_{tag}", f"thigh_{tag}", side(HIP + A([0, 0.006, -0.03]), s), side(KNEE, s), 0.062)
        add(f"shank_{tag}", f"shank_{tag}", side(KNEE, s), side(ANK + A([0, 0, 0.03]), s), 0.044)
        add(f"foot_{tag}", f"foot_{tag}", side(ANK + A([-0.020, 0, -0.030]), s), side(BALL + A([0.030, 0, 0.012]), s), 0.029)
    return out


def pick_samples(V, F, N, W, part) -> dict:
    """Surface points that stand for the body: spread evenly inside each segment, weighted by area."""
    area = np.zeros(len(V))
    cross = np.linalg.norm(np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]), axis=1) / 6
    for k in range(3):
        np.add.at(area, F[:, k], cross)
    dom = np.argmax(W, axis=1)
    names = [JOINTS[i][0] for i in dom]
    pid = {p: i for i, p in enumerate(PARTS)}
    hem = ((part == pid["shirt"]) & ((V[:, 2] < 0.925) | (V[:, 2] > 1.462))) | ((part == pid["trousers"]) & ((V[:, 2] > 0.915) | (V[:, 2] < 0.07)))
    cuff = (part == pid["shirt"]) & np.isin(names, ["forearm_l", "forearm_r"]) & (np.minimum(*(np.linalg.norm(V - side(WRI, s), axis=1) for s in (1, -1))) < 0.055)
    under_hat = (part == pid["skin"]) & (hat(V) < 0.004)
    usable = ~(hem | cuff | under_hat | np.isin(part, [pid["vest"], pid["visor"]]))
    seg_of = {"head": ("head", "neck"), "chest": ("chest", "clav_l", "clav_r"), "pelvis": ("pelvis", "lumbar")}
    vertex, segment, weight = [], [], []
    for si, seg in enumerate(SEGMENTS):
        base, tag = (seg[:-2], seg[-2:]) if seg[-2:] in ("_l", "_r") else (seg, "")
        bones = seg_of.get(seg) or {"hand": (f"hand{tag}", f"finger1{tag}", f"finger2{tag}", f"thumb{tag}"), "foot": (f"foot{tag}", f"toe{tag}")}.get(base) or (seg,)
        ok = usable & np.isin(names, bones)
        if base == "foot":
            ok &= N[:, 2] > -0.3
        if base == "hand":
            ok &= (part == pid["gloves"]) & ((V - side(WRI, 1 if tag == "_l" else -1)) @ side(FORE, 1 if tag == "_l" else -1) > -0.040)
        cand = np.flatnonzero(ok)
        P, a = V[cand], area[cand]
        chosen = [int(np.argmin(np.linalg.norm(P - np.average(P, axis=0, weights=a), axis=1)))]
        d = np.linalg.norm(P - P[chosen[0]], axis=1)
        for _ in range(SAMPLES[base] - 1):
            i = int(np.argmax(d))
            chosen.append(i)
            d = np.minimum(d, np.linalg.norm(P - P[i], axis=1))
        owner = np.argmin(np.linalg.norm(P[:, None] - P[chosen][None], axis=2), axis=1)
        share = np.bincount(owner, weights=a, minlength=len(chosen))
        vertex += [int(cand[i]) for i in chosen]
        segment += [si] * len(chosen)
        weight += np.round(share * 1e4, 3).tolist()             # cm2
    return {"vertex": vertex, "segment": segment, "area_cm2": weight}


def main() -> int:
    data = build()
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    out = ROOT / "assets" / "human"
    out.mkdir(parents=True, exist_ok=True)
    (out / "human_model.json").write_text(text + "\n", encoding="utf-8", newline="\n")
    (ROOT / "web" / "human_data.js").write_text(f"window.UMI_HUMAN = {text};\n", encoding="utf-8", newline="\n")
    m = data["mesh"]
    print(f"Human model: {m['vertices']} vertices, {m['triangles']} triangles, {len(data['samples']['vertex'])} surface samples, {len(text) / 1024:.0f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
