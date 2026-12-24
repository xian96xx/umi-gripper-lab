/* One capture project: work area, task, plans and acceptance limits as plain JSON, plus undo and a strict reader. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = node ? factory(require("./scene_library.js"), require("../camera/plans.js")) : factory(root.EDL.scenes, root.EDL.plans);
  if (node) module.exports = api;
  else (root.EDL = root.EDL || {}).project = api;
})(typeof self !== "undefined" ? self : this, function (scenes, plans) {
  "use strict";
  const SCHEMA = "capture_project/1", clone = (o) => JSON.parse(JSON.stringify(o)), num = (v) => typeof v === "number" && isFinite(v), text = (v) => typeof v === "string" && v.length < 200;
  /** Fields a step of each kind can have. */
  const STEPS = {
    walk: { label: "行走", path: true }, turn: { label: "转身" }, pick: { label: "取物", object: true, hand: true, posture: true }, place: { label: "放下", object: true, to: true, posture: true }, work: { label: "操作", target: true, style: true, duration: true },
    hold: { label: "抓住推车", cart: true }, release: { label: "松开推车" }, squat: { label: "蹲下", duration: true }, bend: { label: "弯腰", duration: true }, stand: { label: "起身" }, reach: { label: "伸手", target: true, hand: true, duration: true }, wait: { label: "等待", duration: true },
  };
  const STYLES = { arrange: "整理", open: "拆箱", tape: "封箱", wipe: "擦拭" };

  function create(id, config) {
    const layout = scenes.create(id);
    return { schema: SCHEMA, name: `${layout.name} · ${layout.task.name}`, scene: id, layout, plans: plans.presets(layout, config.camera_types), active: "E", limits: { ...config.acceptance } };
  }
  const plan = (P) => P.plans.find((p) => p.id === P.active) || P.plans[0];
  /** The built-in plan as it came, or null. */
  const original = (P, id, config) => plans.presets(scenes.create(P.scene), config.camera_types).find((p) => p.id === id) || null;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changed = (P, id, config) => { const o = original(P, id, config), p = P.plans.find((q) => q.id === id); return !!(o && p && !same(o.cams, p.cams)); };
  function nextId(P) { for (let i = 1; ; i++) if (!P.plans.some((p) => p.id === `U${i}`)) return `U${i}`; }
  /** A copy of the active plan under a new name; it becomes the active one. */
  function saveAs(P, name) { const p = { id: nextId(P), name, builtin: false, cams: clone(plan(P).cams) }; P.plans.push(p); P.active = p.id; return p; }

  /** A new step of a kind with sensible targets. */
  function step(type, L) {
    const s = { type }, k = STEPS[type], o = L.objects[0], spots = places(L);
    if (k.path) s.path = [];
    if (k.object) s.object = o && o.id;
    if (k.to) s.to = spots[0] && spots[0][0];
    if (k.target) { if (type === "work" && o) s.object = o.id; else s.at = spots[0] && spots[0][0]; }
    if (k.style) s.style = "arrange";
    if (k.duration) s.duration = 2;
    if (k.cart) s.cart = L.carts[0] && L.carts[0].id;
    if (type === "turn") s.by = Math.PI / 2;
    return s;
  }
  /** Every named place of a layout: [id, label]. */
  const places = (L) => [...L.groups.flatMap((g) => g.places || []), ...L.carts.flatMap((c) => c.places || []), ...L.objects.flatMap((o) => o.places || []), ...(L.points || [])].map((p) => [p.id, p.label]);
  /** Nearest place to p where furniture of this size does not overlap anything. */
  function freeSpot(L, size, p) {
    const half = (g, s) => { const c = Math.abs(Math.cos(g.yaw)), n = Math.abs(Math.sin(g.yaw)); return [(c * s[0] + n * s[1]) / 2, (n * s[0] + c * s[1]) / 2]; };
    const taken = L.groups.map((g) => ({ p: g.p, h: half(g, scenes.asset(g.kind, g.opt).size) })), [x0, y0, x1, y1] = L.size;
    for (let r = 0; r <= 8; r += 0.4) for (let i = 0; i < (r ? 16 : 1); i++) {
      const x = p[0] + r * Math.cos((i * Math.PI) / 8), y = p[1] + r * Math.sin((i * Math.PI) / 8);
      if (x - size[0] / 2 < x0 || x + size[0] / 2 > x1 || y - size[1] / 2 < y0 || y + size[1] / 2 > y1) continue;
      if (!taken.some((t) => Math.abs(t.p[0] - x) < t.h[0] + size[0] / 2 + 0.1 && Math.abs(t.p[1] - y) < t.h[1] + size[1] / 2 + 0.1)) return [x, y];
    }
    return p;
  }
  /** New piece of furniture, as close to p as there is room. */
  function addGroup(L, kind, p) {
    const label = scenes.ADDABLE.find((a) => a[0] === kind)[1];
    let i = 1; while (L.groups.some((g) => g.id === `${kind}_n${i}`)) i++;
    const opt = kind === "rack" || kind === "gondola" || kind === "pallet" || kind === "bookcase" ? { seed: 20 + i } : {}, spot = freeSpot(L, scenes.asset(kind, opt).size, p);
    const g = { id: `${kind}_n${i}`, kind, label: `${label}（新增 ${i}）`, p: spot.map((v) => Math.round(v * 100) / 100), yaw: 0, opt, places: [], movable: true };
    L.groups.push(g);
    return g;
  }

  /** Check a project that comes from storage or a file. Returns a clean copy or null. */
  function parse(raw, config) {
    try {
      const P = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!P || P.schema !== SCHEMA || !scenes.NAMES.some(([id]) => id === P.scene) || !text(P.name)) return null;
      const L = clone(P.layout), base = scenes.create(P.scene), list = plans.parse(P.plans, config.camera_types);
      if (!list || !list.length || !L || L.id !== P.scene) return null;
      for (const g of L.groups) if (!scenes.KIND[g.kind] || !text(g.id) || !text(g.label) || !g.p.every(num) || !num(g.yaw)) return null;
      const known = new Set(places(L).map((p) => p[0]));
      for (const o of L.objects) if (!known.has(o.place) || !o.size.every(num)) return null;
      for (const c of L.carts) if (!c.p.every(num) || !num(c.yaw)) return null;
      for (const s of L.task.steps) if (!STEPS[s.type] || (s.path && !s.path.every((q) => q.length === 2 && q.every(num)))) return null;
      const h = L.person; if (!num(h.stature) || h.stature < 1.4 || h.stature > 2.1 || ![h.start.x, h.start.y, h.start.yaw].every(num)) return null;
      scenes.build(L);                                       // has to be buildable
      const limits = {}; for (const k in config.acceptance) limits[k] = P.limits && num(P.limits[k]) ? P.limits[k] : config.acceptance[k];
      return { schema: SCHEMA, name: P.name, scene: P.scene, layout: { ...L, size: base.size, height: base.height, floor: base.floor, zones: base.zones }, plans: list, active: list.some((p) => p.id === P.active) ? P.active : list[0].id, limits };
    } catch (_) { return null; }
  }

  /** Undo and redo over JSON snapshots. */
  class History {
    constructor(max) { this.max = max || 60; this.clear(); }
    clear() { this.back = []; this.ahead = []; }
    /** Remember the state before a change. */
    push(P) { const s = JSON.stringify(P); if (this.back[this.back.length - 1] === s) return; this.back.push(s); if (this.back.length > this.max) this.back.shift(); this.ahead = []; }
    step(P, from, to) { const now = JSON.stringify(P); let s; do { s = from.pop(); } while (s === now); if (!s) return null; to.push(now); return JSON.parse(s); }
    undo(P) { return this.step(P, this.back, this.ahead); }
    redo(P) { return this.step(P, this.ahead, this.back); }
  }
  return { SCHEMA, STEPS, STYLES, create, plan, original, changed, saveAs, step, places, addGroup, parse, History, clone };
});
