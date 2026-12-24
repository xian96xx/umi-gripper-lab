/* The generated human as one skinned mesh. Clothing colours are painted in the shader from the bind pose,
 * so seams and reflective strips stay sharp whatever the mesh resolution. */
(function () {
  "use strict";
  const THREE = window.THREE, EDL = (window.EDL = window.EDL || {});
  const bytes = (s) => { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a.buffer; };

  EDL.OUTFITS = {
    warehouse: { trousers: 0x2b3444, shirt: 0x39506e, vest: 0xe8641b, hat: 0xf2b51d, visor: 0xf2b51d, gloves: 0x434b55, shoes: 0x1f2226, show: 2, bare: 0, logo: 0 },
    retail: { trousers: 0x2a2d33, shirt: 0x1f6f5c, vest: 0x123f36, hat: 0x1f6f5c, visor: 0x18594a, gloves: 0xd9a583, shoes: 0x33373d, show: 1, bare: 1, logo: 1 },
    home: { trousers: 0x4a5a75, shirt: 0xb9c0c8, vest: 0xffffff, hat: 0x2b211c, visor: 0xffffff, gloves: 0xd9a583, shoes: 0x8d8a84, show: 0, bare: 1, logo: 0 },
  };

  EDL.createHumanMesh = function (model) {
    const m = model.mesh, geo = new THREE.BufferGeometry(), q = new Int16Array(bytes(m.position)), pos = new Float32Array(q.length);
    for (let i = 0; i < q.length; i++) pos[i] = q[i] * m.position_unit_m;
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(bytes(m.normal)), 3, true));
    geo.setAttribute("aPart", new THREE.BufferAttribute(Float32Array.from(new Uint8Array(bytes(m.part))), 1));
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint8Array(bytes(m.bone)), 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(new Uint8Array(bytes(m.weight)), 4, true));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes(m.index)), 1));
    // Index entries up to the end of the shoes, the peak and the vest: optional clothing comes last.
    const partOf = geo.getAttribute("aPart").array, idx = geo.index.array, ends = [6, 7, 8].map((p) => { let i = idx.length; while (i > 0 && partOf[idx[i - 1]] >= p) i--; return i; });
    const U = { uCol: { value: model.parts.map(() => new THREE.Color()) }, uBare: { value: 0 }, uWrist: { value: new THREE.Vector3(...model.joints.find((j) => j.name === "hand_l").p) }, uFore: { value: new THREE.Vector3(...model.bind.fore) }, uLogo: { value: 0 } };
    U.uCol.value[2].set(0xd9a583);
    const paint = `
      int part = int(vPart + 0.5);
      vec3 q = vec3(vBind.x, abs(vBind.y), vBind.z);
      float along = dot(q - uWrist, uFore);                 // distance past the wrist
      if (part == 1 && (vBind.z < 0.905 || along > -0.036)) discard;
      if (part == 4 && along < -0.046) discard;
      if (part == 7 && (vBind.z < 0.928 || seg(q, vec3(-0.012, 0.205, 1.395), vec3(-0.012, 0.235, 1.20)) < 0.084 || seg(q, vec3(0.03, 0.0, 1.455), vec3(-0.06, 0.0, 1.53)) < 0.088
        || (vBind.x > 0.0 && q.y < 0.012 + max(vBind.z - 1.20, 0.0) * 0.26))) discard;
      vec3 c = uCol[part];
      if (part == 0) { c *= vBind.z > 0.905 && vBind.z < 0.955 ? 0.45 : 1.0; c *= 1.0 - 0.18 * smoothstep(0.012, 0.0, abs(abs(vBind.x) - 0.004)) * step(0.10, abs(vBind.y)); }
      if (part == 1) { c *= vBind.z > 1.438 ? 0.72 : 1.0; if (uLogo > 0.5 && vBind.x > 0.0 && abs(vBind.y - 0.075) < 0.026 && abs(vBind.z - 1.300) < 0.010) c = vec3(0.93); }
      if (part == 2) {
        vec2 e = vec2(abs(vBind.y) - 0.030, vBind.z - 1.606);
        if (vBind.x > 0.055) { float lid = length(e * vec2(1.0, 2.3)); if (lid < 0.0105) { c = vec3(0.88); if (length(e) < 0.0050) c = vec3(0.10, 0.07, 0.05); } else if (lid < 0.0122) c *= 0.55; if (abs(e.x) < 0.017 && abs(e.y - 0.0155 + e.x * e.x * 9.0) < 0.0028) c = vec3(0.10, 0.07, 0.05); }
        float lip = length(vec2(vBind.y / 0.021, (vBind.z - 1.5475 - vBind.y * vBind.y * 6.0) / 0.0050)); if (vBind.x > 0.075 && lip < 1.0) c = mix(c, vec3(0.60, 0.28, 0.24), 0.55 * smoothstep(1.0, 0.6, lip));
      }
      if (part == 3 || part == 6) c *= vBind.z < 1.572 && vBind.x > -0.09 ? 0.92 : 1.0;
      if (part == 4 && uBare > 0.5 && along < -0.012) c = uCol[1] * 0.80;
      if (part == 5) { if (vBind.z < 0.017) c = mix(c, vec3(0.75), 0.55); }
      if (part == 7) {
        float strip = max(max(step(abs(vBind.z - 1.035), 0.024), step(abs(vBind.z - 1.150), 0.024)), step(abs(abs(vBind.y) - 0.092), 0.022) * step(1.15, vBind.z));
        c = mix(c, vec3(0.83, 0.85, 0.80), strip);
      }
      diffuseColor.rgb *= c;`;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.0 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = `attribute float aPart; varying float vPart; varying vec3 vBind;\n${sh.vertexShader}`.replace("#include <begin_vertex>", "#include <begin_vertex>\n vPart = aPart; vBind = position;");
      sh.fragmentShader = `uniform vec3 uCol[8]; uniform float uBare; uniform float uLogo; uniform vec3 uWrist; uniform vec3 uFore; varying float vPart; varying vec3 vBind;\nfloat seg(vec3 p, vec3 a, vec3 b) { vec3 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }\n${sh.fragmentShader}`.replace("#include <color_fragment>", paint);
    };
    const mesh = new THREE.SkinnedMesh(geo, mat), n = model.joints.length;
    mesh.bind(new THREE.Skeleton(Array.from({ length: n }, () => new THREE.Bone()), Array.from({ length: n }, () => new THREE.Matrix4())), new THREE.Matrix4());
    mesh.bindMode = "detached";                     // the parent group still places the person
    mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    const sk = mesh.skeleton;
    let src = null;
    sk.update = function () {                       // the solver already gives world * inverse bind
      if (!src) return;
      for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) sk.boneMatrices[16 * i + 4 * c + r] = src[12 * i + 4 * r + c];
      for (let i = 0; i < n; i++) sk.boneMatrices[16 * i + 15] = 1;
      if (sk.boneTexture) sk.boneTexture.needsUpdate = true;
    };
    return {
      mesh,
      dress(name) { const o = EDL.OUTFITS[name]; model.parts.forEach((p, i) => { if (p !== "skin") U.uCol.value[i].set(o[p]); }); U.uBare.value = o.bare; U.uLogo.value = o.logo; geo.setDrawRange(0, ends[o.show]); },
      pose(M) { src = M; },
    };
  };
})();
