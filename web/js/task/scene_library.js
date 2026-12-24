/* Work areas for the Capture Designer. Everything is boxes and upright cylinders in metres (x, y on the floor, z up),
 * and the very same primitives are drawn on screen and used as occluders by the ray engine.
 * Layouts, goods and names are invented for the demo. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).scenes = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const Q = Math.PI / 2;
  // Surface pattern, painted by the viewer.
  const S = { plain: 0, carton: 1, wood: 2, steel: 3, goods: 4, fabric: 5, tote: 6, panel: 7 };
  const box = (x, y, z, dx, dy, dz, c, k, yaw) => ({ s: "box", p: [x, y, z], d: [dx, dy, dz], c, k: k || 0, yaw: yaw || 0 });
  const cyl = (x, y, z, r, h, c, k) => ({ s: "cyl", p: [x, y, z], d: [2 * r, 2 * r, h], c, k: k || 0, yaw: 0 });
  /** Small repeatable generator, so the goods on a shelf are the same on every run. */
  const rng = (seed) => { let a = seed >>> 0; return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; }; };
  const KRAFT = [0xb58a58, 0xa97d4c, 0xc09868, 0x9f7748], GOODS = [0xb8463c, 0xd9a13b, 0x3f7d58, 0x35608f, 0xe3dccf, 0x7a5a8c, 0xc96f3b, 0x4f8c93];

  /* ---------------- assets ---------------- */
  const KIND = {
    /** Pallet rack, front towards -y. holes: [x, level, width] stay empty for the task. */
    rack({ w = 2.7, d = 0.9, h = 2.5, levels = [0.14, 1.0, 1.8], holes = [], seed = 1, fill = 0.92 } = {}) {
      const P = [], r = rng(seed * 7919), post = 0.08;
      for (const x of [-w / 2 + post / 2, w / 2 - post / 2]) for (const y of [-d / 2 + post / 2, d / 2 - post / 2]) P.push(box(x, y, h / 2, post, post, h, 0x2f5597, S.steel));
      levels.forEach((z, i) => {
        for (const y of [-d / 2 + 0.03, d / 2 - 0.03]) P.push(box(0, y, z - 0.07, w - 2 * post, 0.05, 0.11, 0xd9702a, S.steel));
        P.push(box(0, 0, z - 0.012, w - 0.1, d - 0.08, 0.024, 0x8d949b));
        const free = (a, b) => !holes.some(([hx, lv, hw]) => lv === i && a < hx + hw / 2 && b > hx - hw / 2), top = (levels[i + 1] || h + 0.35) - z - 0.14;
        for (const y of [-0.21, 0.21]) for (let x = -w / 2 + 0.14; x < w / 2 - 0.40;) {
          const cw = 0.34 + 0.05 * Math.floor(r() * 4), ch = Math.min(top - 0.02, 0.24 + 0.05 * Math.floor(r() * 6)), ok = r() < fill, a = x, b = x + cw;
          if (b > w / 2 - 0.10) break;
          if (ok && (y > 0 || free(a, b))) P.push(box(a + cw / 2, y, z + ch / 2, cw - 0.02, 0.37, ch, KRAFT[Math.floor(r() * 4)], S.carton));
          x = b + 0.015;
        }
      });
      return { parts: P, size: [w, d, h] };
    },
    /** Shop shelf, front towards -y, goods in rows. double adds the same on the back. */
    gondola({ w = 3.0, d = 0.45, h = 1.6, levels = [0.16, 0.55, 0.93, 1.29], holes = [], seed = 3, double = false } = {}) {
      const P = [], r = rng(seed * 104729), depth = double ? d * 2 : d;
      P.push(box(0, double ? 0 : d / 2 - 0.02, h / 2, w, 0.04, h, 0xd6d9d6, S.panel));
      for (const x of [-w / 2 + 0.015, w / 2 - 0.015]) P.push(box(x, 0, h / 2, 0.03, depth, h, 0xc3c8c6));
      for (const side of double ? [-1, 1] : [-1]) {
        const y0 = double ? side * (d / 2 + 0.01) : 0;
        levels.forEach((z, i) => {
          P.push(box(0, y0, z - 0.015, w - 0.06, d - 0.05, 0.03, 0xeceeec));
          P.push(box(0, y0 + side * (d / 2 - 0.02), z - 0.02, w - 0.06, 0.012, 0.045, side < 0 ? 0xc0392f : 0x1f6f5c));
          const top = (levels[i + 1] || h + 0.06) - z - 0.05;
          for (let x = -w / 2 + 0.06; x < w / 2 - 0.10;) {
            const n = 2 + Math.floor(r() * 3), pw = 0.07 + 0.02 * Math.floor(r() * 4), ph = Math.min(top - 0.03, 0.12 + 0.03 * Math.floor(r() * 6)), c = GOODS[Math.floor(r() * GOODS.length)], round = r() < 0.35;
            for (let j = 0; j < n && x < w / 2 - 0.10; j++, x += pw + 0.012) {
              const cx = x + pw / 2;
              if (side < 0 && holes.some(([hx, lv, hw]) => lv === i && Math.abs(cx - hx) < hw / 2 + pw / 2)) continue;
              const y = y0 + side * 0.05;
              P.push(round ? cyl(cx, y, z + ph / 2, pw / 2, ph, c, S.goods) : box(cx, y, z + ph / 2, pw, 0.24, ph, c, S.goods));
            }
            x += 0.02;
          }
        });
      }
      return { parts: P, size: [w, depth, h] };
    },
    table({ w = 1.6, d = 0.75, h = 0.80, c = 0xc7b08c, leg = 0x5b636c, back = 0, shelf = true } = {}) {
      const P = [box(0, 0, h - 0.02, w, d, 0.04, c, S.wood)];
      for (const x of [-w / 2 + 0.05, w / 2 - 0.05]) for (const y of [-d / 2 + 0.05, d / 2 - 0.05]) P.push(box(x, y, (h - 0.04) / 2, 0.05, 0.05, h - 0.04, leg, S.steel));
      if (shelf) P.push(box(0, 0, 0.22, w - 0.1, d - 0.1, 0.02, 0x9aa1a8));
      if (back) {                                                   // packing bench: rolls and a shelf behind the work area
        for (const x of [-w / 2 + 0.04, w / 2 - 0.04]) P.push(box(x, d / 2 - 0.04, h + back / 2, 0.04, 0.04, back, leg, S.steel));
        P.push(box(0, d / 2 - 0.12, h + back, w, 0.26, 0.025, 0x9aa1a8), cyl(-w / 4, d / 2 - 0.12, h + back + 0.10, 0.09, 0.17, 0xd9d2c2), cyl(w / 6, d / 2 - 0.12, h + back + 0.09, 0.07, 0.15, 0xb07a3e), box(w / 3, d / 2 - 0.12, h + back + 0.08, 0.2, 0.16, 0.13, 0x35608f, S.goods));
      }
      return { parts: P, size: [w, d, h] };
    },
    counter({ w = 2.0, d = 0.62, h = 0.90, c = 0xe7e4dd, top = 0x4c5258, tall = 0 } = {}) {
      const P = [box(0, 0.02, h / 2 - 0.02, w, d - 0.04, h - 0.04, c, S.panel), box(0, 0, h - 0.02, w + 0.02, d, 0.04, top)];
      for (let x = -w / 2 + 0.5; x < w / 2 - 0.1; x += 0.5) P.push(box(x - 0.06, -d / 2 + 0.015, h * 0.72, 0.012, 0.02, 0.14, 0x8f979e));
      if (tall) P.push(box(0, d / 2 - 0.03, h + tall / 2, w, 0.02, tall, 0xdedbd2));
      return { parts: P, size: [w, d, h] };
    },
    /** Open wall cupboard. z is the underside. */
    cupboard({ w = 1.6, d = 0.34, z = 1.35, h = 0.75, c = 0xe7e4dd, goods = 5, seed = 5 } = {}) {
      const r = rng(seed * 31337), P = [box(0, d / 2 - 0.01, z + h / 2, w, 0.02, h, c), box(0, 0, z + 0.01, w, d, 0.02, c), box(0, 0, z + h - 0.01, w, d, 0.02, c), box(0, 0, z + h * 0.52, w - 0.04, d - 0.02, 0.018, c)];
      for (const x of [-w / 2 + 0.01, w / 2 - 0.01]) P.push(box(x, 0, z + h / 2, 0.02, d, h, c));
      for (let i = 0; i < goods; i++) { const ph = 0.10 + 0.10 * r(), x = -w / 2 + 0.12 + (i * (w - 0.24)) / goods; P.push(cyl(x, 0.02, z + h * 0.52 + 0.009 + ph / 2, 0.045, ph, GOODS[Math.floor(r() * 8)], S.goods)); }
      return { parts: P, size: [w, d, z + h] };
    },
    bookcase({ w = 1.2, d = 0.36, h = 1.5, levels = [0.08, 0.50, 0.92], c = 0xa9855c, holes = [], seed = 9 } = {}) {
      const r = rng(seed * 6007), P = [box(0, d / 2 - 0.01, h / 2, w, 0.02, h, c, S.wood), box(0, 0, h - 0.012, w, d, 0.024, c, S.wood)];
      for (const x of [-w / 2 + 0.012, w / 2 - 0.012]) P.push(box(x, 0, h / 2, 0.024, d, h, c, S.wood));
      levels.forEach((z, i) => {
        P.push(box(0, 0, z - 0.012, w - 0.05, d - 0.02, 0.024, c, S.wood));
        for (let x = -w / 2 + 0.05; x < w / 2 - 0.08;) { const bw = 0.03 + 0.02 * r(), bh = 0.20 + 0.10 * r(); if (!holes.some(([hx, lv, hw]) => lv === i && Math.abs(x - hx) < hw / 2 + bw) && r() < 0.8) P.push(box(x + bw / 2, 0.02, z + bh / 2, bw, 0.22, bh, GOODS[Math.floor(r() * 8)], S.goods)); x += bw + 0.004; }
      });
      return { parts: P, size: [w, d, h] };
    },
    sofa({ w = 2.0, d = 0.88, c = 0x66727d } = {}) {
      const P = [box(0, 0.02, 0.20, w, d - 0.04, 0.26, c, S.fabric), box(0, d / 2 - 0.11, 0.55, w, 0.22, 0.56, c, S.fabric)];
      for (const s of [-1, 1]) P.push(box(s * (w / 2 - 0.09), -0.02, 0.36, 0.18, d - 0.06, 0.40, c, S.fabric), box(s * (w / 4 - 0.05), -0.09, 0.39, w / 2 - 0.22, d - 0.34, 0.14, 0x7a8791, S.fabric));
      return { parts: P, size: [w, d, 0.83] };
    },
    chair({ c = 0x8a6a48 } = {}) {
      const P = [box(0, 0, 0.44, 0.42, 0.42, 0.035, c, S.wood), box(0, 0.19, 0.76, 0.40, 0.025, 0.22, c, S.wood)];
      for (const x of [-0.18, 0.18]) for (const y of [-0.18, 0.18]) P.push(box(x, y, y > 0 ? 0.43 : 0.21, 0.035, 0.035, y > 0 ? 0.86 : 0.42, c, S.wood));
      return { parts: P, size: [0.42, 0.42, 0.87] };
    },
    fridge: () => ({ parts: [box(0, 0, 0.92, 0.70, 0.68, 1.80, 0xcfd4d8, S.panel), box(0, -0.345, 1.18, 0.68, 0.012, 0.01, 0x8f979e), box(0.28, -0.355, 1.38, 0.02, 0.03, 0.30, 0x8f979e), box(0.28, -0.355, 0.90, 0.02, 0.03, 0.30, 0x8f979e)], size: [0.70, 0.70, 1.82] }),
    tv: () => ({ parts: [box(0, 0, 0.22, 1.7, 0.40, 0.42, 0x8a6a48, S.wood), box(0, 0.04, 0.86, 1.25, 0.05, 0.72, 0x1c2024), box(0, 0.04, 0.47, 0.30, 0.18, 0.06, 0x1c2024)], size: [1.7, 0.4, 1.22] }),
    plant: () => ({ parts: [cyl(0, 0, 0.16, 0.15, 0.32, 0xb9aa95), cyl(0, 0, 0.50, 0.02, 0.40, 0x6b4f35), cyl(0, 0, 0.86, 0.24, 0.42, 0x4c7a4c, S.fabric), cyl(0, 0, 1.16, 0.15, 0.24, 0x5a8a56, S.fabric)], size: [0.5, 0.5, 1.28] }),
    pallet({ layers = 3, seed = 2 } = {}) {
      const r = rng(seed * 4241), P = [box(0, 0, 0.13, 1.1, 1.0, 0.03, 0xa88458, S.wood)];
      for (const y of [-0.42, 0, 0.42]) P.push(box(0, y, 0.06, 1.1, 0.1, 0.11, 0x97764e, S.wood));
      for (let l = 0; l < layers; l++) for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) P.push(box(-0.27 + 0.54 * i, -0.24 + 0.48 * j, 0.145 + 0.32 * l + 0.16, 0.52, 0.46, 0.315, KRAFT[Math.floor(r() * 4)], S.carton));
      return { parts: P, size: [1.1, 1.0, 0.145 + 0.32 * layers] };
    },
    pillar: () => ({ parts: [box(0, 0, 1.5, 0.40, 0.40, 3.0, 0xc9cccd, S.panel), box(0, 0, 0.45, 0.42, 0.42, 0.90, 0xe0b23a)], size: [0.42, 0.42, 3.0] }),
    screen: ({ w = 1.6, h = 1.8 } = {}) => ({ parts: [box(0, 0, h / 2 + 0.05, w, 0.04, h - 0.1, 0x7f93a6, S.panel), box(-w / 2 + 0.1, 0, 0.02, 0.05, 0.45, 0.04, 0x4c5258), box(w / 2 - 0.1, 0, 0.02, 0.05, 0.45, 0.04, 0x4c5258)], size: [w, 0.45, h] }),
    totes({ n = 3 } = {}) { const P = []; for (let i = 0; i < n; i++) P.push(box(0, 0, 0.15 + 0.29 * i, 0.58, 0.38, 0.28, i % 2 ? 0x3d6d9c : 0x47794f, S.tote)); return { parts: P, size: [0.58, 0.38, 0.29 * n] }; },
    checkout: () => ({ parts: [box(0, 0, 0.42, 1.9, 0.62, 0.84, 0xe3e4e0, S.panel), box(-0.25, 0, 0.87, 1.35, 0.50, 0.05, 0x2a2e33), box(0.70, 0.05, 1.00, 0.10, 0.10, 0.28, 0x3a4047), box(0.70, 0.02, 1.24, 0.36, 0.05, 0.26, 0x1c2024), box(0.70, -0.22, 0.90, 0.22, 0.16, 0.08, 0x3a4047)], size: [1.9, 0.62, 1.37] }),
    /** Interior wall. The main view draws it cut at 1.1 m; cameras and rays use the full height. */
    wall: ({ w = 2, t = 0.12, h = 2.7, z = 0 } = {}) => ({ parts: [box(0, 0, z + h / 2, w, t, h, 0xf1f1ed)], size: [w, t, h], wall: true }),
  };
  /** Things a user can add. */
  const ADDABLE = [["rack", "货架"], ["gondola", "商品货架"], ["screen", "隔断屏"], ["pillar", "立柱"], ["pallet", "码垛纸箱"], ["table", "工作台"], ["totes", "周转箱"], ["bookcase", "书柜"], ["plant", "绿植"]];

  const THING = {
    carton: (o) => [box(0, 0, 0, ...o.size, o.c || 0xb58a58, S.carton)],
    tote: (o) => { const [x, y, z] = o.size, c = o.c || 0x3d6d9c, t = 0.018; return [box(0, 0, -z / 2 + 0.01, x, y, 0.02, c), ...[-1, 1].flatMap((s) => [box((s * (x - t)) / 2, 0, 0, t, y, z, c, S.tote), box(0, (s * (y - t)) / 2, 0, x, t, z, c, S.tote)])]; },
    pack: (o) => [box(0, 0, 0, ...o.size, o.c, S.goods)],
    can: (o) => [cyl(0, 0, 0, o.size[0] / 2, o.size[2], o.c, S.goods)],
    cup: (o) => [cyl(0, 0, 0, o.size[0] / 2, o.size[2], o.c), cyl(0, 0, o.size[2] / 2 + 0.0005, o.size[0] / 2 - 0.006, 0.001, 0x4a3428)],
    plate: (o) => [cyl(0, 0, -o.size[2] / 4, o.size[0] / 3, o.size[2] / 2, o.c), cyl(0, 0, o.size[2] / 4, o.size[0] / 2, o.size[2] / 2, o.c)],
  };
  const cart = (o) => {
    const L = o.length, W = o.width, P = [box(0, 0, 0.20, L, W, 0.05, 0x46617f, S.plain)];
    for (const x of [-L / 2 + 0.12, L / 2 - 0.12]) for (const y of [-W / 2 + 0.08, W / 2 - 0.08]) P.push(cyl(x, y, 0.075, 0.06, 0.15, 0x23272c));
    for (const y of [-W / 2 + 0.03, W / 2 - 0.03]) P.push(box(-L / 2 + 0.02, y, (0.2 + o.handle) / 2, 0.03, 0.03, o.handle - 0.2, 0x8f979e, S.steel));
    P.push({ ...box(-L / 2 - 0.0, 0, o.handle, 0.03, W - 0.03, 0.028, 0xd9702a), grip: true }, box(-L / 2 + 0.02, 0, 0.55, 0.02, W - 0.06, 0.03, 0x8f979e, S.steel));
    return P;
  };

  /* ---------------- scenes ---------------- */
  const g = (id, kind, label, x, y, yaw, opt, places) => ({ id, kind, label, p: [x, y], yaw: yaw || 0, opt: opt || {}, places: places || [], movable: kind !== "wall" });
  const front = (edge) => [[Q, edge]];                             // reachable from the -y side only; roof: height of the next shelf above
  /** exo: [position, rotation in degrees] of the three default fixed cameras, found by the greedy search in camera/suggest.js. */
  const DEFAULT = {
    warehouse() {
      return {
        id: "warehouse", exo: [[[0.25, 4.75, 3.1], [0, 26, 14.5]], [[11.75, 0.25, 2.2], [0, 25.4, 134.7]], [[0.25, 7.75, 2.2], [0, 19.3, -47.3]]], name: "仓储物流", outfit: "warehouse", size: [0, 0, 12, 8], height: 3.4, floor: "concrete",
        zones: [{ label: "拣货通道", rect: [2.3, 4.85, 9.0, 6.75], c: 0xd8b33a }, { label: "打包区", rect: [7.7, 0.3, 11.6, 3.4], c: 0x5b8fc9 }],
        groups: [
          g("rack_a", "rack", "货架 A", 3.9, 7.35, 0, { seed: 1, holes: [[-0.45, 1, 0.62], [0.65, 0, 0.66]] }, [
            { id: "a_mid", label: "货架 A 中层", p: [-0.45, -0.25, 1.0], faces: front(0.20), roof: 1.67 }, { id: "a_low", label: "货架 A 底层", p: [0.65, -0.28, 0.14], faces: front(0.17), roof: 0.87 }]),
          g("rack_b", "rack", "货架 B", 6.7, 7.35, 0, { seed: 2, holes: [[-0.5, 1, 0.62]] }, [{ id: "b_mid", label: "货架 B 中层", p: [-0.5, -0.25, 1.0], faces: front(0.20), roof: 1.67 }]),
          g("rack_c", "rack", "货架 C", 3.9, 4.2, 0, { seed: 3 }), g("rack_d", "rack", "货架 D", 6.7, 4.2, 0, { seed: 4 }),
          g("bench", "table", "打包台", 9.3, 0.80, Math.PI, { w: 1.9, d: 0.80, h: 0.86, back: 0.62 }, [{ id: "bench_mid", label: "打包台面", p: [-0.10, -0.12, 0.86], faces: front(0.28) }, { id: "bench_side", label: "打包台侧位", p: [0.62, -0.12, 0.86], faces: front(0.28) }]),
          g("pallet_1", "pallet", "码垛区", 5.4, 1.2, 0, { layers: 3, seed: 5 }), g("pillar_1", "pillar", "立柱", 8.65, 3.35, 0),
        ],
        carts: [{ id: "cart", label: "平板推车", p: [1.25, 2.35], yaw: Q, length: 0.95, width: 0.62, handle: 1.0, places: [{ id: "cart_1", label: "推车前位", p: [0.20, 0, 0.225] }, { id: "cart_2", label: "推车后位", p: [-0.20, 0, 0.225] }] }],
        objects: [{ id: "carton_1", kind: "carton", label: "纸箱 1", size: [0.38, 0.30, 0.26], place: "a_mid", c: 0xc09868 }, { id: "carton_2", kind: "carton", label: "纸箱 2", size: [0.36, 0.32, 0.24], place: "a_low", c: 0xa97d4c }],
        person: { label: "采集员", stature: 1.72, start: { x: 0.95, y: 0.75, yaw: Q } },
        task: {
          name: "推车取货到打包", steps: [
            { type: "hold", cart: "cart", label: "抓住推车" }, { type: "walk", path: [[1.25, 5.45], [2.75, 5.45]], label: "推车进通道" }, { type: "release", label: "松开推车" },
            { type: "pick", object: "carton_1", label: "中层取货" }, { type: "place", object: "carton_1", to: "cart_1", label: "放上推车" },
            { type: "pick", object: "carton_2", label: "底层取货" }, { type: "place", object: "carton_2", to: "cart_2", label: "放上推车" },
            { type: "walk", path: [[3.05, 6.25]], label: "回到车后" }, { type: "hold", cart: "cart", label: "抓住推车" }, { type: "walk", path: [[10.55, 5.45], [10.55, 3.35]], label: "推到打包区" }, { type: "release", label: "松开推车" },
            { type: "pick", object: "carton_1", label: "取箱" }, { type: "place", object: "carton_1", to: "bench_mid", label: "放上打包台" }, { type: "work", object: "carton_1", style: "tape", duration: 7, label: "封箱" },
          ],
        },
      };
    },
    retail() {
      return {
        id: "retail", exo: [[[7.75, 0.25, 2.2], [0, 18.9, 129.2]], [[0.25, 3.25, 2.9], [0, 40.3, -29.6]], [[4.75, 0.25, 2.9], [0, 37.5, 118.6]]], name: "商超零售", outfit: "retail", size: [0, 0, 11, 8], height: 3.2, floor: "tile",
        zones: [{ label: "补货区", rect: [0.3, 0.5, 3.1, 3.2], c: 0x4f9d7f }, { label: "收银区", rect: [7.9, 0.5, 10.7, 2.6], c: 0x5b8fc9 }],
        groups: [
          g("shelf_1", "gondola", "货架 1", 5.6, 4.0, 0, { w: 4.0, seed: 3, double: true, holes: [[-0.55, 2, 0.50], [0.30, 0, 0.56]] }, [
            { id: "s1_eye", label: "货架 1 第三层", p: [-0.55, -0.26, 0.93], faces: front(0.21), roof: 1.24 }, { id: "s1_low", label: "货架 1 底层", p: [0.30, -0.30, 0.16], faces: front(0.17), roof: 0.51 }]),
          g("shelf_2", "gondola", "货架 2", 5.6, 6.2, 0, { w: 4.0, seed: 7, double: true }), g("shelf_wall", "gondola", "靠墙货架", 10.70, 5.0, -Q, { w: 4.2, h: 1.9, levels: [0.16, 0.58, 1.0, 1.42], seed: 11 }),
          g("bench", "table", "补货台", 1.25, 2.55, 0, { w: 1.7, d: 0.75, h: 0.80, c: 0xb9bdb9 }, [{ id: "bench_l", label: "补货台左侧", p: [-0.45, -0.10, 0.80], faces: front(0.28) }, { id: "bench_r", label: "补货台右侧", p: [0.42, -0.10, 0.80], faces: front(0.28) }]),
          g("totes_1", "totes", "空周转箱", 0.45, 0.85, 0, { n: 3 }), g("checkout", "checkout", "收银台", 9.2, 1.5, 0), g("pallet_1", "pallet", "到货纸箱", 1.0, 6.6, 0, { layers: 2, seed: 8 }),
        ],
        carts: [],
        objects: [
          { id: "tote_1", kind: "tote", label: "周转箱", size: [0.40, 0.34, 0.20], place: "bench_r", c: 0x3d6d9c, places: [{ id: "tote_a", label: "周转箱内左", p: [0.0, 0.08, 0.02] }, { id: "tote_b", label: "周转箱内右", p: [0.0, -0.08, 0.02] }] },
          { id: "box_1", kind: "carton", label: "到货箱", size: [0.42, 0.34, 0.26], place: "bench_l", c: 0xb58a58 },
          { id: "can_1", kind: "can", label: "罐装商品", size: [0.09, 0.09, 0.15], place: "tote_a", c: 0xb8463c }, { id: "pack_1", kind: "pack", label: "盒装商品", size: [0.07, 0.10, 0.18], place: "tote_b", c: 0xd9a13b },
        ],
        points: [{ id: "floor_1", label: "货架前地面", p: [5.95, 2.85, 0] }],
        person: { label: "采集员", stature: 1.68, start: { x: 2.7, y: 0.9, yaw: Math.PI } },
        task: {
          name: "拆箱补货", steps: [
            { type: "work", object: "box_1", style: "open", duration: 5, label: "拆箱" }, { type: "pick", object: "tote_1", label: "搬起周转箱" }, { type: "walk", path: [[2.8, 2.0], [4.2, 2.5]], label: "搬到货架" },
            { type: "place", object: "tote_1", to: "floor_1", label: "放下周转箱" }, { type: "pick", object: "can_1", hand: "r", label: "取罐装商品" }, { type: "place", object: "can_1", to: "s1_eye", label: "补到第三层" },
            { type: "pick", object: "pack_1", hand: "r", label: "取盒装商品" }, { type: "place", object: "pack_1", to: "s1_low", label: "补到底层" }, { type: "work", at: "s1_eye", style: "arrange", duration: 5, label: "调整排面" },
            { type: "pick", object: "tote_1", label: "收起周转箱" }, { type: "walk", path: [[4.2, 2.4], [2.8, 1.9]], label: "搬回补货区" }, { type: "place", object: "tote_1", to: "bench_r", label: "放回补货台" }, { type: "work", object: "box_1", style: "tape", duration: 4, label: "整理包装" },
          ],
        },
      };
    },
    home() {
      return {
        id: "home", exo: [[[10.75, 4.45, 2.4], [0, 30.5, 158.2]], [[1.75, 0.25, 2.4], [0, 16.1, 58.7]], [[4.75, 7.25, 2.2], [0, 26.8, -96.7]]], name: "家庭生活", outfit: "home", size: [0, 0, 11, 7.5], height: 2.7, floor: "wood",
        zones: [{ label: "客厅", rect: [0.2, 0.2, 5.3, 7.3], c: 0x8a9aa8 }, { label: "厨房和餐厅", rect: [5.7, 0.2, 10.8, 7.3], c: 0xb59a6a }],
        groups: [
          g("wall_s", "wall", "隔墙（南段）", 5.5, 1.45, Q, { w: 2.9 }), g("wall_n", "wall", "隔墙（北段）", 5.5, 5.70, Q, { w: 3.6 }), g("wall_top", "wall", "门洞上沿", 5.5, 3.40, Q, { w: 1.0, h: 0.6, z: 2.1 }),
          g("sofa", "sofa", "沙发", 2.4, 6.55, 0), g("coffee", "table", "茶几", 2.4, 4.75, 0, { w: 1.1, d: 0.60, h: 0.44, c: 0xa9855c, leg: 0x8a6a48, shelf: false }, [{ id: "coffee_mid", label: "茶几上", p: [0.20, -0.08, 0.44], faces: [[Q, 0.22], [0, 0.75], [Math.PI, 0.35]] }]),
          g("tv", "tv", "电视柜", 2.4, 0.55, Math.PI), g("bookcase", "bookcase", "书柜", 0.45, 3.0, Q, { holes: [[0, 1, 0.52]] }, [{ id: "book_mid", label: "书柜中层", p: [0, -0.02, 0.50], faces: front(0.20), roof: 0.89 }]),
          g("counter", "counter", "橱柜台面", 8.3, 7.05, 0, { w: 3.2, tall: 0.45 }, [{ id: "sink", label: "台面左侧", p: [-0.90, -0.05, 0.90], faces: front(0.28) }, { id: "counter_r", label: "台面右侧", p: [0.55, -0.05, 0.90], faces: front(0.28) }]),
          g("cupboard", "cupboard", "吊柜", 8.3, 7.18, 0, { w: 3.0, goods: 9 }, [{ id: "cup_low", label: "吊柜下层", p: [0.35, -0.03, 1.37], faces: front(0.41) }]), g("fridge", "fridge", "冰箱", 10.45, 6.95, 0),
          g("dining", "table", "餐桌", 8.4, 2.9, 0, { w: 1.5, d: 0.85, h: 0.75, c: 0xb08d62, leg: 0x8a6a48, shelf: false }, [{ id: "dining_mid", label: "餐桌上", p: [-0.35, 0.18, 0.75], faces: [[-Q, 0.25]] }]),
          g("chair_1", "chair", "餐椅 1", 8.05, 2.25, Math.PI), g("chair_2", "chair", "餐椅 2", 8.85, 2.25, Math.PI), g("chair_3", "chair", "餐椅 3", 9.45, 2.95, -Q), g("plant", "plant", "绿植", 4.85, 0.65, 0),
        ],
        carts: [],
        objects: [
          { id: "cup_1", kind: "cup", label: "水杯", size: [0.08, 0.08, 0.10], place: "coffee_mid", c: 0xd8d3c7 }, { id: "plate_1", kind: "plate", label: "盘子", size: [0.20, 0.20, 0.025], place: "dining_mid", c: 0xe9e7e0 },
          { id: "basket_1", kind: "tote", label: "收纳箱", size: [0.42, 0.32, 0.20], place: "rug", c: 0xb9a27c },
        ],
        points: [{ id: "rug", label: "客厅地面", p: [3.75, 2.55, 0] }],
        person: { label: "采集员", stature: 1.65, start: { x: 1.1, y: 3.6, yaw: 0 } },
        task: {
          name: "跨房间收拾", steps: [
            { type: "pick", object: "cup_1", hand: "r", label: "茶几取水杯" }, { type: "walk", path: [[4.4, 3.5], [6.4, 3.5], [7.2, 5.4]], label: "走到厨房" }, { type: "place", object: "cup_1", to: "sink", label: "放到台面" },
            { type: "pick", object: "plate_1", hand: "r", label: "餐桌取盘" }, { type: "place", object: "plate_1", to: "cup_low", label: "盘子放进吊柜" }, { type: "work", at: "counter_r", style: "wipe", duration: 5, label: "擦台面" },
            { type: "walk", path: [[7.0, 4.7], [6.4, 3.5], [4.5, 3.5]], label: "回客厅" }, { type: "pick", object: "basket_1", label: "搬起收纳箱" }, { type: "place", object: "basket_1", to: "book_mid", label: "放进书柜" },
          ],
        },
      };
    },
  };

  /* ---------------- world ---------------- */
  const spin = (p, a) => [Math.cos(a) * p[0] - Math.sin(a) * p[1], Math.sin(a) * p[0] + Math.cos(a) * p[1], p[2]];
  /** Turn an editable layout into what motion, rays and viewer need. */
  function build(L) {
    const groups = [], places = {}, solids = [];
    const [x0, y0, x1, y1] = L.size, H = L.height, T = 0.1;
    const shell = [["北墙", (x0 + x1) / 2, y1 + T / 2, x1 - x0 + 2 * T, T], ["南墙", (x0 + x1) / 2, y0 - T / 2, x1 - x0 + 2 * T, T], ["西墙", x0 - T / 2, (y0 + y1) / 2, T, y1 - y0], ["东墙", x1 + T / 2, (y0 + y1) / 2, T, y1 - y0]]
      .map(([label, x, y, dx, dy], i) => ({ id: `shell_${i}`, kind: "shell", label, p: [x, y], yaw: 0, parts: [box(0, 0, H / 2, dx, dy, H, 0xd3d7da)], size: [dx, dy, H], movable: false, shell: true }));
    for (const G of [...L.groups, ...shell]) {
      const made = G.parts ? G : { ...G, ...KIND[G.kind](G.opt) };
      groups.push(made);
      for (const q of G.places || []) { const w = spin(q.p, G.yaw); places[q.id] = { ...q, p: [G.p[0] + w[0], G.p[1] + w[1], w[2]], yaw: G.yaw, faces: q.faces, owner: G.id }; }
      if (!G.shell && made.parts.some((b) => b.p[2] - b.d[2] / 2 < 1.2)) solids.push({ x: G.p[0], y: G.p[1], hx: made.size[0] / 2, hy: made.size[1] / 2, c: Math.cos(G.yaw), s: Math.sin(G.yaw), label: G.label });
    }
    for (const q of L.points || []) places[q.id] = { ...q, yaw: 0 };
    const carts = L.carts.map((c) => ({ ...c, parts: cart(c) }));
    for (const c of carts) for (const q of c.places) places[q.id] = { ...q, cart: c.id, yaw: 0, exit: "top", faces: [[0, c.length / 2 + q.p[0]], [Q, c.width / 2], [-Q, c.width / 2]] };
    for (const o of L.objects) for (const q of o.places || []) places[q.id] = { ...q, inside: o.id, yaw: 0, exit: "top", faces: [[0, o.size[0] / 2 + q.p[0]], [Q, o.size[1] / 2 + q.p[1]], [2 * Q, o.size[0] / 2 - q.p[0]], [-Q, o.size[1] / 2 - q.p[1]]] };
    const objects = L.objects.map((o) => ({ ...o, parts: THING[o.kind](o) }));
    /** Name of whatever stands on the floor within r of (x, y), or null. */
    function blocked(x, y, r) {
      if (x < x0 + r || x > x1 - r || y < y0 + r || y > y1 - r) return "墙";
      for (const b of solids) { const dx = x - b.x, dy = y - b.y, u = Math.abs(b.c * dx + b.s * dy) - b.hx, w = Math.abs(-b.s * dx + b.c * dy) - b.hy; if (Math.hypot(Math.max(u, 0), Math.max(w, 0)) < r) return b.label; }
      return null;
    }
    return { layout: L, groups, places, carts, objects, blocked, size: L.size, height: H };
  }
  const NAMES = [["warehouse", "仓储物流"], ["retail", "商超零售"], ["home", "家庭生活"]];
  return { NAMES, KIND, ADDABLE, SURFACE: S, create: (id) => DEFAULT[id](), build, asset: (kind, opt) => KIND[kind](opt || {}) };
});
