/* Kinematic Preview scene: bench, person, both grippers, eight live cameras.
 * Object behaviour comes from simulation/kinematics.js; this file only draws it. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = window.EDL;
  const { KinematicWorld, HandFollower } = EDL.kinematics, TaskFSM = EDL.TaskFSM;
  const VIEWS = {
    third: { theta: 2.52, phi: 1.06, radius: 1.48, target: [0.02, 0.17, 0.02] },
    side: { theta: 1.5, phi: 1.12, radius: 1.18, target: [0, 0.12, 0.04] },
    top: { theta: 0, phi: 0.12, radius: 1.12, target: [0, 0.03, -0.04] },
  };
  const LIMITS = { x: [-0.36, 0.36], y: [-0.2, 0.24], z: [0.025, 0.28], open: [0, 110] };
  const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v));
  const JAW_DPS = 240, HISTORY_S = 8, OVERLAY = 1, END_HOLD_S = 1.2;   // hold the last frame so the result can be read

  EDL.createLiveScene = function ({ gl, a3d, factory, canvas, grid, syncLimitMs, onScene, onProps, onManual, onTrack }) {
    const scene = new THREE.Scene(), mj = new THREE.Group();
    mj.rotation.x = -Math.PI / 2;                                   // simulation is Z up, three.js is Y up
    scene.add(mj);
    gl.lights(scene);
    const ctx = canvas.getContext("2d"), gctx = grid.getContext("2d");
    const mat = (rough) => new THREE.MeshStandardMaterial({ roughness: rough });
    const box = (w, d, h, x, y, z, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), m); b.position.set(x, y, z); b.receiveShadow = true; mj.add(b); return b; };
    const table = box(1.16, 0.68, 0.04, 0, 0.05, -0.021, mat(0.8)), pad = box(0.76, 0.42, 0.004, 0, 0.04, -0.0021, mat(0.92)), wall = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.72), mat(0.9));
    wall.rotation.x = Math.PI / 2; wall.position.set(0, 0.4, 0.32); wall.receiveShadow = true;   // one-sided: invisible from behind
    mj.add(wall);
    const avatar = EDL.buildCollectorAvatar(), exo = EDL.buildExoTripod();
    mj.add(avatar.group, exo.group, exo.exoCam);
    const rigs = { L: EDL.buildGripperRig(a3d, gl.partGeos, 0x2f7be0, true), R: EDL.buildGripperRig(a3d, gl.partGeos, 0xd9730d, true) };
    mj.add(rigs.L.rig, rigs.R.rig);
    const propGroup = new THREE.Group(), marks = new THREE.Group();
    mj.add(propGroup, marks);
    const ring = (r0, r1, color) => { const m = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 40), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })); m.layers.set(OVERLAY); return m; };
    const selRing = ring(0.055, 0.060, 0x22b8cf);
    selRing.visible = false;
    mj.add(selRing);

    const orbit = new EDL.Orbit(canvas, { ...VIEWS.third, min: 0.3, max: 2.2, fov: 44 });
    orbit.cam.layers.enable(OVERLAY);
    let view = "third", def = null, props = [], selected = null, counter = 1, track = null, variant = "standard";
    let mode = "demo", t = 0, playing = true, speed = 1, tool = "orbit", active = "R", showPerson = true, showFrustums = true;
    let world = null, manual = null, history = null, gridTick = 0;
    const faults = { txMm: 0, tiltDeg: 0, occlude: false, lagMs: 0, encFrozen: false };
    orbit.onMove = () => { if (view === "ego") api.setView("third"); };

    // ---- props ---------------------------------------------------------------------------
    const nameOf = (id) => (a3d.catalog.find((c) => c.id === id) || { name_zh: id }).name_zh;
    function addProp(d) {
      const mesh = factory.make(d.assetId);
      if (!mesh) return null;
      const p = { id: d.id || `${d.assetId}_${counter++}`, assetId: d.assetId, name: nameOf(d.assetId), pos: [d.pos[0], d.pos[1], d.pos[2] || 0], rotDeg: Number(d.rotDeg || 0), scale: Number(d.scale || 1), static: !!d.static, mesh };
      mesh.userData.propId = p.id;
      mesh.rotation.z = (p.rotDeg * Math.PI) / 180;
      mesh.scale.setScalar(p.scale);
      propGroup.add(mesh);
      props.push(p);
      return p;
    }
    const emitProps = () => onProps && onProps(props.find((p) => p.id === selected) || null);
    function rebuild() {
      track = EDL.previewTrack.build({ specs: a3d.kinematic_specs, props, tasks: def.tasks, demo: def.demo, variant });
      t = Math.min(t, track.duration);
      if (onTrack) onTrack(track);
    }
    function resetManual() {
      world = new KinematicWorld(a3d.kinematic_specs);
      world.load(props, def.tasks);
      const start = (w) => ({ target: w.pos.slice(), open: w.open, jaw: w.open, follower: new HandFollower(w.pos) });
      manual = { L: start(def.demo.left_wps[0]), R: start(def.demo.right_wps[0]) };
      history = { t: [], L: [], R: [], jL: [], jR: [], trackers: { L: new EDL.motion.Tracker(), R: new EDL.motion.Tracker() } };
      if (onManual) onManual(active, handState(active));
    }
    const handState = (h) => ({ x: manual[h].target[0], y: manual[h].target[1], z: manual[h].target[2], open: manual[h].open });
    function changed() { if (mode === "demo") rebuild(); else for (const p of props) syncWorld(p); emitProps(); }
    function syncWorld(p) {
      let o = world.get(p.id);
      if (!o) o = world.add(p);
      if (o.scale !== p.scale) world.resize(p.id, p.scale);
      o.rotDeg = p.rotDeg;
      if (!o.heldBy && p === props.find((x) => x.id === selected)) { o.pos[0] = p.pos[0]; o.pos[1] = p.pos[1]; if (!o.static) o.pos[2] = Math.max(o.pos[2], world.supportAt(o, p.pos[0], p.pos[1])); o.vz = 0; }
    }

    // ---- frame ---------------------------------------------------------------------------
    function demoPose() {
      const x = Math.min(track.n - 1, t * track.hz), i = Math.floor(x), j = Math.min(track.n - 1, i + 1), u = x - i;
      const v3 = (a) => [0, 1, 2].map((k) => a[3 * i + k] + (a[3 * j + k] - a[3 * i + k]) * u), v1 = (a) => a[i] + (a[j] - a[i]) * u;
      return { k: i, L: { tcp: v3(track.L.tcp), jaw: v1(track.L.jaw) }, R: { tcp: v3(track.R.tcp), jaw: v1(track.R.jaw) }, objs: new Map(track.objects.map((o) => [o.id, v3(o.pos)])) };
    }
    function manualPose(dt) {
      const hands = {};
      for (const id of ["L", "R"]) {
        const h = manual[id], step = JAW_DPS * dt;
        h.jaw += Math.min(step, Math.max(-step, h.open - h.jaw));
        hands[id] = { tcp: h.follower.step(h.target, dt).slice(), openDeg: h.jaw };
      }
      const out = world.step(dt, hands);
      history.t.push(world.t); history.L.push(out.L); history.R.push(out.R);
      history.jL.push(history.trackers.L.push(world.t, hands.L.tcp) ?? NaN); history.jR.push(history.trackers.R.push(world.t, hands.R.tcp) ?? NaN);
      while (history.t.length > 2 && world.t - history.t[0] > HISTORY_S) for (const k of ["t", "L", "R", "jL", "jR"]) history[k].shift();
      return { k: 0, L: { tcp: hands.L.tcp, jaw: out.L }, R: { tcp: hands.R.tcp, jaw: out.R }, objs: new Map(world.objects.map((o) => [o.id, o.pos])) };
    }
    function taskStates(k) {
      if (mode === "demo") return track.tasks.map((s) => ({ def: s.def, fixed: s.fixed, phase: TaskFSM.PHASES[s.phase[k]], done: !!s.done[k], distMm: s.dist[k], events: s.events.filter((e) => e.t <= t + 1e-6) }));
      return world.tasks.map((s) => { const o = world.get(s.def.propId), fixed = !!(o && o.static); return { def: s.def, fixed, phase: s.fsm.phase, done: fixed ? s.inTarget : s.fsm.done, distMm: s.distMm == null ? -1 : s.distMm, events: s.fsm.events }; });
    }
    let last = null;
    function tick(dt) {
      if (mode === "demo" && playing) { t += dt * speed; if (t > track.duration + END_HOLD_S) t = 0; }
      if (mode === "manual") moveByKeys(dt);
      const pose = mode === "demo" ? demoPose() : manualPose(Math.min(dt, 0.05));
      for (const id of ["L", "R"]) { rigs[id].setPose(pose[id].tcp); rigs[id].setOpenDeg(pose[id].jaw); rigs[id].frustumGroup.visible = showFrustums; }
      for (const p of props) { const q = pose.objs.get(p.id); if (q) p.mesh.position.set(q[0], q[1], q[2]); }
      avatar.group.visible = showPerson;
      const wrist = (p, s) => new THREE.Vector3(p[0] + s * 0.015, p[1] - 0.045, p[2] + 0.085);
      avatar.updatePose(wrist(pose.L.tcp, -1), wrist(pose.R.tcp, 1));
      rigs.R.occluder.visible = faults.occlude;
      const off = Math.abs(faults.txMm) > 0.05 || Math.abs(faults.tiltDeg) > 0.05, tipMm = rigs.R.setPodError(faults.txMm, faults.tiltDeg, off);
      const sel = props.find((p) => p.id === selected);
      selRing.visible = !!sel;
      if (sel) selRing.position.set(sel.mesh.position.x, sel.mesh.position.y, 0.004);
      const now = mode === "demo" ? Math.min(t, track.duration) : world.t, tasks = taskStates(pose.k), clocks = EDL.clock.read(now, { right: faults.lagMs });
      marks.children.forEach((m) => { const s = tasks.find((x) => x.def.id === m.userData.task); m.material.color.set(s && s.done ? 0x2f9e55 : 0xf2c14e); });
      const mid = clocks.map((c) => c.errorMs).sort((a, b) => a - b), ref = (mid[4] + mid[5]) / 2;
      for (const c of clocks) c.offMs = c.errorMs - ref;
      const frozen = mode === "demo" ? track.R.jaw[0] : faults.frozenAt;
      last = { mode, t: now, duration: mode === "demo" ? track.duration : null, L: { ...pose.L, reading: pose.L.jaw }, R: { ...pose.R, reading: faults.encFrozen ? frozen : pose.R.jaw },
        distMm: 1000 * Math.hypot(...[0, 1, 2].map((k) => pose.L.tcp[k] - pose.R.tcp[k])), tipMm, tasks, clocks, spreadMs: EDL.clock.spreadMs(clocks) };
      render();
      return last;
    }

    // ---- drawing -------------------------------------------------------------------------
    const CELLS = [["ego_rgb", "Ego 头戴", () => avatar.egoCam], ["exo_rgb", "Exo 外置", () => exo.exoCam], ["l_rgb", "左爪 RGB", () => rigs.L.cameras.rgb], ["r_rgb", "右爪 RGB", () => rigs.R.cameras.rgb],
      ["l_slam_l", "左爪 SLAM 左", () => rigs.L.cameras.slamL], ["l_slam_r", "左爪 SLAM 右", () => rigs.L.cameras.slamR], ["r_slam_l", "右爪 SLAM 左", () => rigs.R.cameras.slamL], ["r_slam_r", "右爪 SLAM 右", () => rigs.R.cameras.slamR]];
    function render() {
      scene.updateMatrixWorld(true);
      for (const [cam, target] of [[avatar.egoCam, avatar.egoTargetMj], [exo.headPivot, exo.targetMj], [exo.exoCam, exo.targetMj]]) { cam.up.set(0, 1, 0); cam.lookAt(mj.localToWorld(target.clone())); }
      scene.updateMatrixWorld(true);
      gl.shadows();
      gl.fit(canvas, 1.5);
      gl.draw(ctx, scene, view === "ego" ? avatar.egoCam : orbit.update(), 0, 0, canvas.width, canvas.height);
      if (gridTick++ % 2) return;                                    // camera wall runs at half rate
      gl.fit(grid, 1.5);
      const k = grid.width / grid.clientWidth, gap = Math.round(3 * k), head = Math.round(18 * k), w = Math.floor((grid.width - 3 * gap) / 4), h = Math.floor((grid.height - gap) / 2) - head;
      gctx.fillStyle = "#0e1013"; gctx.fillRect(0, 0, grid.width, grid.height);
      gctx.font = `${Math.round(11 * k)}px ${getComputedStyle(document.body).fontFamily}`; gctx.textBaseline = "middle";
      const byId = new Map(last.clocks.map((c) => [c.id, c]));
      CELLS.forEach(([id, label, cam], i) => {
        const x = (i % 4) * (w + gap), y = Math.floor(i / 4) * (h + head + gap), c = byId.get(id), late = Math.abs(c.offMs) > syncLimitMs;
        gctx.fillStyle = late ? "#7a1f1a" : "#22272d"; gctx.fillRect(x, y, w, head);
        gctx.fillStyle = "#e4e7eb"; gctx.textAlign = "left"; gctx.fillText(label, x + 6 * k, y + head / 2);
        if (w / k > 118) { gctx.textAlign = "right"; gctx.fillText(`${c.stampMs.toFixed(0)} ms`, x + w - 6 * k, y + head / 2); }   // narrow screens: the table has it
        gl.draw(gctx, scene, cam(), x, y + head, w, h, i > 3 ? "grayscale(1) contrast(1.2)" : null);
        if (id === "r_rgb" && faults.occlude) { gctx.fillStyle = "#7a1f1a"; gctx.fillRect(x + 6 * k, y + head + h - 22 * k, 62 * k, 16 * k); gctx.fillStyle = "#fff"; gctx.textAlign = "left"; gctx.fillText("镜头遮挡", x + 11 * k, y + head + h - 14 * k); }
      });
    }

    // ---- input ---------------------------------------------------------------------------
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
    const aim = (e) => { const b = canvas.getBoundingClientRect(); ptr.set(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2); ray.setFromCamera(ptr, orbit.cam); };
    let dragging = null;
    orbit.grab = (e) => {
      if (tool !== "move" || view === "ego" || e.button) return false;
      aim(e);
      const h = ray.intersectObjects(props.map((p) => p.mesh), true)[0];
      if (!h) return false;
      let o = h.object;
      while (o && !o.userData.propId) o = o.parent;
      selected = o.userData.propId; dragging = props.find((p) => p.id === selected);
      if (mode === "demo") { api.setPlaying(false); t = 0; }
      canvas.setPointerCapture(e.pointerId);
      emitProps();
      return true;
    };
    canvas.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      aim(e);
      if (!ray.ray.intersectPlane(plane, hit)) return;
      dragging.pos[0] = clamp(hit.x, LIMITS.x); dragging.pos[1] = clamp(-hit.z, LIMITS.y);
      changed();
    });
    for (const n of ["pointerup", "pointercancel"]) canvas.addEventListener(n, () => { dragging = null; });
    const keys = new Set(), MOVES = { a: [0, -1], d: [0, 1], s: [1, -1], w: [1, 1], q: [2, -1], e: [2, 1] };
    const typing = (e) => /^(input|select|textarea)$/i.test(e.target.tagName) && e.target.type !== "range" && e.target.type !== "checkbox";
    window.addEventListener("keydown", (e) => {
      if (mode !== "manual" || !canvas.offsetParent || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === " ") { e.preventDefault(); if (!e.repeat) api.setHand(active, { open: manual[active].open > 30 ? 4 : 50 }); } else if (MOVES[k]) keys.add(k);
    });
    window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => keys.clear());
    function moveByKeys(dt) {
      if (!keys.size) return;
      const h = manual[active], b = [LIMITS.x, LIMITS.y, LIMITS.z];
      for (const k of keys) { const [ax, s] = MOVES[k]; h.target[ax] = clamp(h.target[ax] + s * 0.24 * dt, b[ax]); }
      if (onManual) onManual(active, handState(active));
    }

    // ---- interface -----------------------------------------------------------------------
    const api = {
      tick,
      get track() { return track; },
      get history() { return history; },
      get playing() { return playing; },
      get mode() { return mode; },
      loadScene(id) {
        def = a3d.scenes[id];
        table.material.color.set(def.theme.table_color); pad.material.color.set(def.theme.mat_color); wall.material.color.set(def.theme.wall_color);
        marks.children.forEach((m) => { m.geometry.dispose(); m.material.dispose(); });
        propGroup.clear(); marks.clear();
        props = []; selected = null; t = 0;
        def.props.forEach(addProp);
        for (const k of def.tasks) { const r = k.radiusMm / 1000, m = ring(r - 0.0025, r, 0xf2c14e); m.position.set(k.target[0], k.target[1], 0.0012); m.userData.task = k.id; marks.add(m); }
        rebuild(); resetManual(); emitProps();
        if (onScene) onScene(def);
      },
      setVariant(v) { variant = v; t = 0; rebuild(); },
      setMode(m) { if (m === mode) return; mode = m; if (m === "manual") resetManual(); else rebuild(); },
      setPlaying(p) { playing = p; if (api.onPlaying) api.onPlaying(p); },
      setSpeed(s) { speed = s; },
      seek(x) { t = Math.min(track.duration, Math.max(0, x)); },
      setTool(x) { tool = x; canvas.style.cursor = x === "move" ? "move" : ""; },
      setView(v) { view = v; if (VIEWS[v]) orbit.go(VIEWS[v]); if (api.onView) api.onView(v); },
      setPerson(v) { showPerson = v; },
      setFrustums(v) { showFrustums = v; },
      setFaults(f) { if (f.encFrozen && !faults.encFrozen && last) faults.frozenAt = last.R.jaw; Object.assign(faults, f); },
      setActiveHand(h) { active = h; if (onManual) onManual(h, handState(h)); },
      setHand(h, p) {
        const m = manual[h];
        ["x", "y", "z"].forEach((k, i) => { if (p[k] != null) m.target[i] = clamp(p[k], LIMITS[k]); });
        if (p.open != null) m.open = clamp(p.open, LIMITS.open);
        if (onManual) onManual(h, handState(h));
      },
      addProp(assetId) { const p = addProp({ assetId, pos: [(Math.random() - 0.5) * 0.24, -0.03 + Math.random() * 0.16, 0] }); if (p) { selected = p.id; changed(); } return p; },
      updateSelected(u) {
        const p = props.find((x) => x.id === selected);
        if (!p) return;
        if (u.x != null) p.pos[0] = clamp(u.x, LIMITS.x);
        if (u.y != null) p.pos[1] = clamp(u.y, LIMITS.y);
        if (u.rotDeg != null) { p.rotDeg = u.rotDeg; p.mesh.rotation.z = (p.rotDeg * Math.PI) / 180; }
        if (u.scale != null) { p.scale = u.scale; p.mesh.scale.setScalar(p.scale); }
        if (mode === "demo") { api.setPlaying(false); t = 0; }
        changed();
      },
      deleteSelected() {
        const p = props.find((x) => x.id === selected);
        if (!p) return;
        propGroup.remove(p.mesh); props = props.filter((x) => x !== p); selected = null;
        if (mode === "manual") world.remove(p.id);
        changed();
      },
    };
    return api;
  };
})();
