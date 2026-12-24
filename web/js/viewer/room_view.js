/* View of a room: orbit, straight-down plan, or through one of the simulated cameras. Scene axes: x, y floor, z up. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {}), FOV = 42;
  const v3 = (p) => new THREE.Vector3(p[0], p[2], -p[1]), back = (q) => [q.x, -q.z, q.y];

  EDL.RoomView = class {
    constructor() {
      this.persp = new THREE.PerspectiveCamera(FOV, 1.6, 0.05, 90); this.ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 60); this.sim = new THREE.PerspectiveCamera(50, 1.6, 0.05, 40);
      this.mode = "persp"; this.goal = { theta: -1.05, phi: 0.95, radius: 12, x: 5, y: 4, z: 0.5 }; this.cur = { ...this.goal }; this.plan = { radius: 10, x: 5, y: 4 }; this.ray = new THREE.Raycaster(); this.w = this.h = 1;
    }
    /** Whole room in view. */
    home(size) {
      const w = size[2] - size[0], d = size[3] - size[1]; this.size = size;
      Object.assign(this.goal, { theta: -1.12, phi: 0.92, radius: (Math.hypot(w, d) / 2 / Math.sin((FOV * Math.PI) / 360)) * 0.80, x: size[0] + w * 0.5, y: size[1] + d * 0.47, z: 0.3 });
      Object.assign(this.plan, { radius: 0, x: size[0] + w / 2, y: size[1] + d / 2 });
    }
    jump() { this.cur = { ...this.goal }; }
    focus(p, r) { Object.assign(this.goal, { x: p[0], y: p[1], z: p[2] == null ? 0.6 : p[2], radius: r || Math.min(this.goal.radius, 5) }); Object.assign(this.plan, { x: p[0], y: p[1] }); }
    rotate(dx, dy) { const g = this.goal; g.theta -= dx * 0.007; g.phi = Math.min(1.54, Math.max(0.05, g.phi - dy * 0.007)); }
    pan(dx, dy) {
      if (this.mode === "top") { const k = (2 * this.half()) / this.h; this.plan.x -= dx * k; this.plan.y += dy * k; return; }
      const g = this.goal, k = (2 * g.radius * Math.tan((this.persp.fov * Math.PI) / 360)) / this.h, s = Math.sin(g.theta), c = Math.cos(g.theta), f = Math.min(3, 1 / Math.max(0.25, Math.cos(g.phi)));
      g.x += (dx * s - dy * c * f) * k; g.y += (-dx * c - dy * s * f) * k;
      if (this.size) { g.x = Math.min(this.size[2] + 2, Math.max(this.size[0] - 2, g.x)); g.y = Math.min(this.size[3] + 2, Math.max(this.size[1] - 2, g.y)); }
    }
    zoom(k) { if (this.mode === "top") { this.plan.radius = Math.min(20, Math.max(0.8, this.half() * k)); } else this.goal.radius = Math.min(32, Math.max(0.6, this.goal.radius * k)); }
    /** Half the visible height of the plan view in metres. */
    half() { if (this.plan.radius) return this.plan.radius; const [a, b, c, d] = this.size || [0, 0, 10, 8]; return Math.max((d - b) / 2 + 0.55, ((c - a) / 2 + 0.55) * (this.h / this.w)); }
    /** Camera to draw with for a canvas of w x h pixels. */
    update(w, h) {
      this.w = w; this.h = h;
      const c = this.cur, g = this.goal; for (const k in g) c[k] += (g[k] - c[k]) * 0.24;
      if (this.mode === "top") {
        const o = this.ortho, q = this.half(); o.top = q; o.bottom = -q; o.right = (q * w) / h; o.left = -o.right;
        o.up.set(0, 0, -1); o.position.copy(v3([this.plan.x, this.plan.y, 30])); o.lookAt(v3([this.plan.x, this.plan.y, 0])); o.updateProjectionMatrix(); o.updateMatrixWorld(); return (this.cam = o);
      }
      const s = c.radius * Math.sin(c.phi), p = this.persp; p.position.copy(v3([c.x + s * Math.cos(c.theta), c.y + s * Math.sin(c.theta), c.z + c.radius * Math.cos(c.phi)])); p.lookAt(v3([c.x, c.y, c.z])); p.aspect = w / h;
      p.fov = p.aspect < 1.5 ? (360 / Math.PI) * Math.atan((Math.tan((FOV * Math.PI) / 360) * 1.5) / p.aspect) : FOV; p.updateProjectionMatrix();       // narrow windows keep the width of the room p.updateMatrixWorld();
      return (this.cam = p);
    }
    /** Ray through a pixel, in scene axes. */
    rayAt(x, y) { this.ray.setFromCamera(new THREE.Vector2((2 * x) / this.w - 1, 1 - (2 * y) / this.h), this.cam); return { o: back(this.ray.ray.origin), d: back(this.ray.ray.direction) }; }
    /** Pixel of a scene point, or null when it is behind the viewer. */
    toScreen(p) { const q = v3(p).project(this.cam); return q.z > 1 || q.z < -1 ? null : [((q.x + 1) * this.w) / 2, ((1 - q.y) * this.h) / 2]; }
  };
  /** Set a three.js camera to a simulated one. */
  EDL.applyCamera = function (cam, c, P, vfov) {
    const { f, l, u, o } = P, m = cam.matrixWorld.elements, put = (i, p) => { m[4 * i] = p[0]; m[4 * i + 1] = p[2]; m[4 * i + 2] = -p[1]; };
    put(0, l.map((v) => -v)); put(1, u); put(2, f.map((v) => -v)); put(3, o); m[3] = m[7] = m[11] = 0; m[15] = 1;
    cam.matrixAutoUpdate = false; cam.matrix.copy(cam.matrixWorld); cam.matrixWorldNeedsUpdate = false; cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.fov = vfov; cam.near = c.near; cam.far = c.far; cam.aspect = c.resolution[0] / c.resolution[1]; cam.updateProjectionMatrix();
    return cam;
  };
  /** Where a ray meets the height z, or null. */
  EDL.rayPlane = (r, z) => { const t = (z - r.o[2]) / r.d[2]; return isFinite(t) && t > 0 ? [r.o[0] + t * r.d[0], r.o[1] + t * r.d[1], z] : null; };
})();
