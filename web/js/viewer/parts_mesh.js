/* Boxes and cylinders of a work area baked into one mesh per object, with cartons, wood, goods and so on painted
 * in the shader. The ray engine uses the same primitives, so what blocks a ray is what you see. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {});
  const FACES = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, -1, 0], [0, 0, 1]], [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]];
  const SEG = 18, tint = new THREE.Color();

  function bake(parts, cut) {
    const P = [], N = [], C = [], L = [], D = [], K = [], I = [];
    for (const b of parts) {
      const h = [b.d[0] / 2, b.d[1] / 2, b.d[2] / 2], co = Math.cos(b.yaw), si = Math.sin(b.yaw);
      let cz = b.p[2];
      if (cut) { const lo = cz - h[2]; if (lo > cut) continue; h[2] = (Math.min(cz + h[2], cut) - lo) / 2; cz = lo + h[2]; }
      tint.set(b.c);
      const vert = (l, n) => { P.push(b.p[0] + co * l[0] - si * l[1], b.p[1] + si * l[0] + co * l[1], cz + l[2]); N.push(co * n[0] - si * n[1], si * n[0] + co * n[1], n[2]); C.push(tint.r, tint.g, tint.b); L.push(...l); D.push(2 * h[0], 2 * h[1], 2 * h[2]); K.push(b.k); return P.length / 3 - 1; };
      if (b.s === "box") {
        for (const [n, u, v] of FACES) {
          const at = (s, t) => vert([0, 1, 2].map((i) => (n[i] + s * u[i] + t * v[i]) * h[i]), n), a = at(-1, -1), q = at(1, -1), r = at(1, 1), w = at(-1, 1);
          I.push(a, q, r, a, r, w);
        }
      } else {
        const r = h[0];
        for (let i = 0; i < SEG; i++) {
          const a0 = (2 * Math.PI * i) / SEG, a1 = (2 * Math.PI * (i + 1)) / SEG, n0 = [Math.cos(a0), Math.sin(a0), 0], n1 = [Math.cos(a1), Math.sin(a1), 0];
          const a = vert([r * n0[0], r * n0[1], -h[2]], n0), q = vert([r * n1[0], r * n1[1], -h[2]], n1), t = vert([r * n1[0], r * n1[1], h[2]], n1), w = vert([r * n0[0], r * n0[1], h[2]], n0);
          I.push(a, q, t, a, t, w);
          for (const s of [1, -1]) { const n = [0, 0, s], m = vert([0, 0, s * h[2]], n), e0 = vert([r * n0[0], r * n0[1], s * h[2]], n), e1 = vert([r * n1[0], r * n1[1], s * h[2]], n); if (s > 0) I.push(m, e0, e1); else I.push(m, e1, e0); }
        }
      }
    }
    const g = new THREE.BufferGeometry(), f = (name, a, n) => g.setAttribute(name, new THREE.Float32BufferAttribute(a, n));
    f("position", P, 3); f("normal", N, 3); f("color", C, 3); f("aLoc", L, 3); f("aDim", D, 3); f("aKind", K, 1); g.setIndex(I);
    return g;
  }

  const PAINT = `
    int k = int(vKind + 0.5);
    vec3 fa = abs(vLoc) / (vDim * 0.5);
    bool topF = fa.z > 0.999, sideX = fa.x > 0.999;
    vec2 uv = topF ? vLoc.xy : (sideX ? vLoc.yz : vLoc.xz), sz = topF ? vDim.xy : (sideX ? vDim.yz : vDim.xz);
    vec2 e2 = sz * 0.5 - abs(uv); float edge = min(e2.x, e2.y); vec3 c = diffuseColor.rgb;
    if (k == 1) {
      bool alongX = vDim.x > vDim.y; float across = topF ? (alongX ? uv.y : uv.x) : uv.x; bool ends = !topF && (sideX == alongX);
      c *= mix(0.80, 1.0, smoothstep(0.0, 0.010, edge));
      if ((topF || (ends && uv.y > sz.y * 0.5 - 0.055)) && abs(across) < 0.024) c = mix(c, vec3(0.86, 0.78, 0.62), 0.55);
      if (topF && abs(across) < 0.0012) c *= 0.6;
      vec2 l = uv - vec2(sz.x * 0.5 - 0.075, -sz.y * 0.5 + 0.075);
      if (!topF && sz.x > 0.22 && sz.y > 0.16 && abs(l.x) < 0.045 && abs(l.y) < 0.032) { c = vec3(0.90, 0.90, 0.87); if (l.y > -0.004 && l.y < 0.022 && fract(l.x * 260.0 + sin(l.x * 900.0) * 0.3) < 0.45) c = vec3(0.16); if (l.y < -0.012 && fract(l.y * 160.0) < 0.4 && l.x < 0.02) c = vec3(0.35); }
    } else if (k == 2) {
      float g = vDim.x > vDim.y ? uv.y : uv.x, a = vDim.x > vDim.y ? uv.x : uv.y;
      c *= 0.93 + 0.05 * sin(g * 210.0 + 3.0 * sin(a * 5.0)) + 0.03 * sin(g * 57.0 + a * 3.0); c *= mix(0.85, 1.0, smoothstep(0.0, 0.004, edge));
    } else if (k == 3) {
      if (vDim.z > 1.0 && !topF && abs(uv.x) < 0.008 && abs(fract(uv.y * 14.0) - 0.5) < 0.16) c *= 0.35;
    } else if (k == 4) {
      float t = vLoc.z / vDim.z + 0.5, w = sideX || vDim.x == vDim.y ? atan(vLoc.y, vLoc.x) : uv.x / vDim.x;
      if (!topF) { if (t > 0.30 && t < 0.74) c = mix(c, vec3(0.95), 0.72); if (t > 0.52 && t < 0.62) c = mix(diffuseColor.rgb, vec3(0.1), 0.25); if (t > 0.38 && t < 0.44 && fract(w * 9.0) < 0.6) c *= 0.55; } else c *= 0.88;
    } else if (k == 5) {
      c *= 0.95 + 0.05 * sin(uv.x * 900.0) * sin(uv.y * 900.0); c *= mix(0.82, 1.0, smoothstep(0.0, 0.03, edge));
    } else if (k == 6) {
      if (!topF) { c *= abs(fract(uv.x * 11.0) - 0.5) < 0.09 ? 0.82 : 1.0; if (uv.y > sz.y * 0.5 - 0.03) c *= 1.18; }
    } else if (k == 7) {
      c *= mix(0.72, 1.0, smoothstep(0.004, 0.009, edge));
    }
    c *= mix(0.70, 1.0, smoothstep(0.0, 0.22, vHigh));
    diffuseColor.rgb = c;`;
  /** One material for everything built from primitives. */
  EDL.partsMaterial = function (opt) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02, ...opt });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = `attribute vec3 aLoc; attribute vec3 aDim; attribute float aKind; varying vec3 vLoc; varying vec3 vDim; varying float vKind; varying float vHigh;\n${sh.vertexShader}`
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n vLoc = aLoc; vDim = aDim; vKind = aKind; vHigh = (modelMatrix * vec4(position, 1.0)).y;");
      sh.fragmentShader = `varying vec3 vLoc; varying vec3 vDim; varying float vKind; varying float vHigh;\n${sh.fragmentShader}`.replace("#include <color_fragment>", `#include <color_fragment>\n${PAINT}`);
    };
    return m;
  };
  EDL.partsMesh = function (parts, material, cut) { const m = new THREE.Mesh(bake(parts, cut), material); m.castShadow = m.receiveShadow = true; return m; };

  /** Floor drawn once on a canvas and repeated. Returns { map, repeat in metres }. */
  EDL.floorTexture = function (kind) {
    const N = 1024, cv = document.createElement("canvas"); cv.width = cv.height = N;
    const x = cv.getContext("2d"); let s = 7; const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    let metres = 3;
    if (kind === "tile") {
      metres = 2.4; const q = N / 4;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const v = 184 + r() * 9; x.fillStyle = `rgb(${v},${v},${v - 4})`; x.fillRect(i * q, j * q, q, q); x.strokeStyle = "#a9aeb0"; x.lineWidth = 3; x.strokeRect(i * q, j * q, q, q); }
    } else if (kind === "wood") {
      metres = 2.4; const h = N / 16;
      for (let j = 0; j < 16; j++) { let u = -r() * 500; while (u < N) { const w = 420 + r() * 260, v = r(), base = [176 + 18 * v, 143 + 16 * v, 104 + 14 * v]; x.fillStyle = `rgb(${base.map(Math.round)})`; x.fillRect(u, j * h, w, h); x.strokeStyle = "rgba(70,48,28,.55)"; x.lineWidth = 1.5; x.strokeRect(u, j * h, w, h); x.strokeStyle = "rgba(90,62,36,.13)"; x.lineWidth = 1; for (let k = 0; k < 7; k++) { const y = j * h + r() * h; x.beginPath(); x.moveTo(u, y); x.bezierCurveTo(u + w * 0.3, y + r() * 8 - 4, u + w * 0.7, y + r() * 8 - 4, u + w, y); x.stroke(); } u += w; } }
    } else {
      x.fillStyle = "#aeb3b6"; x.fillRect(0, 0, N, N);
      for (let i = 0; i < 5200; i++) { const v = r() < 0.5 ? 0 : 255; x.fillStyle = `rgba(${v},${v},${v},${0.012 + 0.03 * r()})`; x.beginPath(); x.arc(r() * N, r() * N, 1 + r() * 26 * r(), 0, 7); x.fill(); }
      x.strokeStyle = "rgba(70,76,82,.55)"; x.lineWidth = 3; x.strokeRect(0, 0, N, N);
    }
    const map = new THREE.CanvasTexture(cv); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
    return { map, metres };
  };
})();
