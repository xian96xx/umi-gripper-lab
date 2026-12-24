/* One WebGL context for the whole page. Every view is rendered here and copied to its own canvas. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {});

  EDL.createGL = function (a3d) {
    const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(1);
    r.setScissorTest(true);
    r.setClearColor(0x262b31);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;
    const partGeos = {};
    for (const [k, p] of Object.entries(a3d.parts)) partGeos[k] = EDL.makeGeo(p.vertices, p.faces);

    /** Match the bitmap to the size on screen. Returns true if it changed. */
    function fit(canvas, maxRatio) {
      const d = Math.min(window.devicePixelRatio || 1, maxRatio || 1.5);
      const w = Math.max(2, Math.round(canvas.clientWidth * d)), h = Math.max(2, Math.round(canvas.clientHeight * d));
      if (canvas.width === w && canvas.height === h) return false;
      canvas.width = w; canvas.height = h;
      return true;
    }
    function draw(ctx, scene, cam, x, y, w, h, filter) {
      const el = r.domElement;
      if (el.width < w || el.height < h) r.setSize(Math.max(el.width, w), Math.max(el.height, h), false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      r.setViewport(0, 0, w, h);
      r.setScissor(0, 0, w, h);
      r.render(scene, cam);
      if (filter) ctx.filter = filter;
      ctx.drawImage(el, 0, el.height - h, w, h, x, y, w, h);
      if (filter) ctx.filter = "none";
    }
    function lights(scene) {
      scene.add(new THREE.HemisphereLight(0xf4f6f8, 0x5a636e, 0.55));
      const key = new THREE.DirectionalLight(0xffffff, 0.62);
      key.position.set(0.7, 1.5, 0.8);
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      Object.assign(key.shadow.camera, { left: -0.8, right: 0.8, top: 0.8, bottom: -0.8, near: 0.2, far: 3.2 });
      key.shadow.bias = -0.0006;
      key.shadow.normalBias = 0.002;
      const fill = new THREE.DirectionalLight(0xd5e4ff, 0.18);
      fill.position.set(-0.7, 0.6, -0.5);
      scene.add(key, fill);
    }
    return { renderer: r, partGeos, fit, draw, lights, shadows() { r.shadowMap.needsUpdate = true; } };
  };

  /** Orbit camera: drag to rotate, right-drag or shift-drag to pan, wheel to zoom. */
  EDL.Orbit = class {
    constructor(canvas, o) {
      this.cam = new THREE.PerspectiveCamera(o.fov || 42, 1.6, 0.01, 8);
      this.canvas = canvas;
      this.min = o.min; this.max = o.max;
      this.goal = { theta: o.theta, phi: o.phi, radius: o.radius, target: new THREE.Vector3(...o.target) };
      this.cur = { ...this.goal, target: this.goal.target.clone() };
      this.grab = null; // (event) => true when something else takes the drag
      let drag = null;
      canvas.addEventListener("contextmenu", (e) => e.preventDefault());
      canvas.addEventListener("pointerdown", (e) => {
        if (this.grab && this.grab(e)) return;
        drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey };
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener("pointermove", (e) => {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y, g = this.goal;
        drag.x = e.clientX; drag.y = e.clientY;
        if (this.onMove) this.onMove();
        if (drag.pan) {
          const k = (g.radius * 1.1) / canvas.clientHeight, m = this.cam.matrixWorld.elements;
          for (let i = 0; i < 3; i++) g.target.setComponent(i, g.target.getComponent(i) - dx * k * m[i] + dy * k * m[4 + i]);
        } else { g.theta -= dx * 0.008; g.phi = Math.min(1.52, Math.max(0.08, g.phi - dy * 0.008)); }
      });
      const stop = () => { drag = null; };
      canvas.addEventListener("pointerup", stop);
      canvas.addEventListener("pointercancel", stop);
      canvas.addEventListener("wheel", (e) => {
        e.preventDefault();
        if (this.onMove) this.onMove();
        this.goal.radius = Math.min(this.max, Math.max(this.min, this.goal.radius * Math.exp(e.deltaY * 0.0009)));
      }, { passive: false });
    }
    go(v) { Object.assign(this.goal, { theta: v.theta, phi: v.phi, radius: v.radius }); this.goal.target.set(...v.target); }
    update() {
      const c = this.cur, g = this.goal, a = 0.2;
      for (const k of ["theta", "phi", "radius"]) c[k] += (g[k] - c[k]) * a;
      c.target.lerp(g.target, a);
      const s = c.radius * Math.sin(c.phi);
      this.cam.position.set(c.target.x + s * Math.sin(c.theta), c.target.y + c.radius * Math.cos(c.phi), c.target.z + s * Math.cos(c.theta));
      this.cam.lookAt(c.target);
      this.cam.updateMatrixWorld();
      return this.cam;
    }
  };
})();
