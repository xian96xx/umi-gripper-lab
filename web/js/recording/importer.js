/* Turns a pile of files into streams: what each file is, whose data it holds, which columns and units it uses.
 * Whatever had to be guessed or converted is written to notes, so that a person can check it. */
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = node ? factory(require("./table.js"), require("./mp4.js"), require("./align.js")) : factory(root.EDL.table, root.EDL.mp4, root.EDL.align);
  if (node) module.exports = api; else (root.EDL = root.EDL || {}).importer = api;
})(typeof self !== "undefined" ? self : this, function (T, mp4, A) {
  "use strict";
  const VIDEO = /\.(mp4|m4v|mov|webm|mkv)$/i;
  const ROLE_ZH = { ego: "Ego", exo: "Exo", left_wrist: "左腕", right_wrist: "右腕", other: "其他", left: "左手", right: "右手", hand: "单手" };
  const KIND_ZH = { video: "视频", imu: "IMU", gripper: "夹爪开合", ee_pose: "末端位姿", camera_pose: "相机位姿" };
  const label = (kind, role) => (kind === "video" ? `${ROLE_ZH[role] || role} 视频` : kind === "camera_pose" ? `${ROLE_ZH[role] || role} 相机位姿` : kind === "imu" ? `${ROLE_ZH[role] || role} IMU` : `${ROLE_ZH[role] || role}${KIND_ZH[kind]}`).replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, "$1");

  const side = (s) => (/(^|[^a-z])(l|left)([^a-z]|$)|左/i.test(s) ? "left" : /(^|[^a-z])(r|right)([^a-z]|$)|右/i.test(s) ? "right" : null);
  /** Which camera a name means. */
  function camera(name) {
    const s = name.toLowerCase().replace(/([a-z])([0-9])/g, "$1_$2"), h = side(s.replace(/[_.\-]/g, " "));
    if (/ego|head|first|helmet|头/.test(s)) return "ego";
    if (/exo|third|extern|static|side_?cam|front|外部|第三/.test(s)) return "exo";
    if (h) return `${h}_wrist`;
    return "other";
  }

  const plain = (s) => s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "");
  const COLS = {
    t: ["t", "ts", "time", "times", "timestamp", "timestamps", "stamp", "timens", "timeus", "timems", "timestampns", "timestampus", "timestampms", "时间", "时间戳"],
    who: ["side", "hand", "arm", "gripper", "camera", "cam", "sensor", "device", "name", "id", "robot"],
    ax: ["ax", "accx", "accelx", "linearaccelerationx", "accelerationx"], ay: ["ay", "accy", "accely", "linearaccelerationy", "accelerationy"], az: ["az", "accz", "accelz", "linearaccelerationz", "accelerationz"],
    gx: ["gx", "gyrox", "gyrx", "wx", "angularvelocityx"], gy: ["gy", "gyroy", "gyry", "wy", "angularvelocityy"], gz: ["gz", "gyroz", "gyrz", "wz", "angularvelocityz"],
    x: ["x", "px", "posx", "positionx", "tx"], y: ["y", "py", "posy", "positiony", "ty"], z: ["z", "pz", "posz", "positionz", "tz"],
    qx: ["qx", "quatx", "orientationx", "rotx"], qy: ["qy", "quaty", "orientationy", "roty"], qz: ["qz", "quatz", "orientationz", "rotz"], qw: ["qw", "quatw", "orientationw", "rotw"],
    rx: ["rx", "rotvecx", "axisanglex"], ry: ["ry", "rotvecy", "axisangley"], rz: ["rz", "rotvecz", "axisanglez"],
    deg: ["jawdeg", "openingdeg", "angledeg", "opendeg", "gripperdeg", "jawangle"], mm: ["openingmm", "widthmm", "gripperwidthmm", "opening", "width", "gripperwidth", "gripperopening"],
  };
  const NEEDS = { imu: ["ax", "ay", "az", "gx", "gy", "gz"], pose: ["x", "y", "z"] };

  const UNIT = /[_\-. ]+(mm|cm|m|g|dps|deg_?p?s|deg|rad_?p?s|rad|mp?s\^?2|m_s_?2|mps2|ns|us|ms|s|sec)$/i;
  /** A column name on its own and without the unit at its end: accel_x_g -> accelx. */
  const means = (names, s) => names.includes(plain(s)) || names.includes(plain(s.replace(UNIT, "")));
  /** Column positions by meaning. prefix picks one hand of a wide table such as left_x, left_y, right_x. */
  function columns(head, prefix) {
    const out = {};
    for (const [key, names] of Object.entries(COLS)) {
      const i = head.findIndex((h) => { const s = h.replace(/\(.*?\)|\[.*?\]/g, "").trim(), m = prefix && key !== "t" ? prefix.exec(s) : null; return prefix && key !== "t" ? !!m && means(names, s.slice(m[0].length)) : means(names, s); });
      if (i >= 0) out[key] = i;
    }
    return out;
  }
  const has = (c, keys) => keys.every((k) => k in c);

  function streamsOf(table, name) {
    const { head, rows } = table, notes = [], out = [];
    const wide = [["left", /^(left|l)[_\-. ]/i], ["right", /^(right|r)[_\-. ]/i]].map(([s, re]) => [s, columns(head, re)]).filter(([, c]) => Object.keys(c).some((k) => k !== "t"));
    const base = columns(head), parts = [];
    if (!("t" in base)) return { out, notes: [`${name}：找不到时间列，没有导入。时间列可以叫 t_s、timestamp、time_ms 等`] };
    if (wide.length) for (const [s, c] of wide) parts.push([s, { ...c, t: base.t }, rows]);
    else if ("who" in base) {
      const groups = new Map();
      for (const r of rows) { const k = (r[base.who] || "").trim(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
      for (const [k, rs] of groups) parts.push([k, base, rs]);
    } else parts.push([side(name.replace(/[_.\-]/g, " ")) || "hand", base, rows]);

    const stamp = Float64Array.from(rows, (r) => T.number(r[base.t])), unit = T.timeUnit(head[base.t], parts.length > 1 && "who" in base ? Float64Array.from(parts[0][2], (r) => T.number(r[base.t])) : stamp);
    if (unit !== 1) notes.push(`${name}：时间列按${{ 0.001: "毫秒", 0.000001: "微秒", 0.000000001: "纳秒" }[unit]}换算成秒`);
    const isCamera = (k) => /cam/i.test(name) || camera(k) === "ego" || camera(k) === "exo" || /wrist/i.test(k);

    for (const [who, c, rs] of parts) {
      const kinds = [];
      if (has(c, NEEDS.imu)) kinds.push("imu");
      if (has(c, NEEDS.pose)) kinds.push(isCamera(who) ? "camera_pose" : "ee_pose");
      if ("deg" in c || "mm" in c) kinds.push("gripper");
      if (!kinds.length) { notes.push(`${name}：认不出“${who}”的列，没有导入。支持 IMU（ax…gz）、位姿（x y z qx qy qz qw）和夹爪（jaw_deg 或 opening_mm）`); continue; }
      const raw = Float64Array.from(rs, (r) => T.number(r[c.t]) * unit), good = Array.from(raw.keys()).filter((i) => raw[i] === raw[i]);
      let wrong = 0;
      for (let i = 1; i < good.length; i++) if (!(raw[good[i]] > raw[good[i - 1]])) wrong++;
      const order = wrong ? good.sort((a, b) => raw[a] - raw[b]) : good, t = Float64Array.from(order, (i) => raw[i]), col = (k) => Float64Array.from(order, (i) => T.number(rs[i][c[k]]));
      for (const kind of kinds) {
        const v = {};
        const keys = kind === "imu" ? NEEDS.imu : kind === "gripper" ? ["deg", "mm"].filter((k) => k in c) : [...NEEDS.pose, ...(has(c, ["qx", "qy", "qz", "qw"]) ? ["qx", "qy", "qz", "qw"] : has(c, ["rx", "ry", "rz"]) ? ["rx", "ry", "rz"] : [])];
        for (const k of keys) v[k] = col(k);
        let invalid = 0;
        for (let i = 0; i < t.length; i++) if (keys.some((k) => v[k][i] !== v[k][i])) invalid++;
        const role = kind === "camera_pose" ? camera(who) : side(who.replace(/[_.\-0-9]/g, " ")) || "hand", s = { id: `${kind}:${role}`, kind, role, label: label(kind, role), file: name, t, c: v, order_errors: wrong, invalid: invalid + (raw.length - good.length), rows: raw.length };
        units(s, head, c, notes);
        out.push(s);
      }
    }
    return { out, notes };
  }
  const scaled = (a, f) => a.map((x) => x * f);
  const p90 = (a) => { const s = a.filter((x) => x === x).map(Math.abs).sort(); return s[Math.floor(s.length * 0.9)] || 0; };

  /** Metres, radians, m/s2 and quaternions inside; whatever is converted is noted. */
  function units(s, head, c, notes) {
    const v = s.c, say = (x) => notes.push(`${s.file}（${s.label}）：${x}`);
    if (s.kind === "imu") {
      const acc = T.median(v.ax.map((_, i) => Math.hypot(v.ax[i], v.ay[i], v.az[i])));
      if (acc > 0.7 && acc < 1.4) { for (const k of ["ax", "ay", "az"]) v[k] = scaled(v[k], 9.80665); say("加速度单位像是 g，已换算成 m/s²"); }
      if (/deg|dps/i.test(head[c.gx]) || p90(v.gx.map((_, i) => Math.hypot(v.gx[i], v.gy[i], v.gz[i]))) > 20) { for (const k of ["gx", "gy", "gz"]) v[k] = scaled(v[k], Math.PI / 180); say("角速度单位像是 度/秒，已换算成 rad/s"); }
    } else if (s.kind === "gripper") {
      if (v.mm && !/mm/i.test(head[c.mm]) && p90(v.mm) < 1) { v.mm = scaled(v.mm, 1000); say("开口宽度单位像是米，已换算成毫米"); }
    } else {
      if (/(^|[^a-z])cm\b|_cm/i.test(head[c.x])) { for (const k of ["x", "y", "z"]) v[k] = scaled(v[k], 0.01); say("位置单位是厘米，已换算成米"); }
      else if (/mm\b|_mm/i.test(head[c.x]) || Math.max(p90(v.x), p90(v.y), p90(v.z)) > 50) { for (const k of ["x", "y", "z"]) v[k] = scaled(v[k], 0.001); say("位置单位像是毫米，已换算成米"); }
      if (v.rx) {
        const n = v.rx.length, q = { qx: new Float64Array(n), qy: new Float64Array(n), qz: new Float64Array(n), qw: new Float64Array(n) };
        for (let i = 0; i < n; i++) { const a = Math.hypot(v.rx[i], v.ry[i], v.rz[i]), k = a > 1e-9 ? Math.sin(a / 2) / a : 0.5; q.qx[i] = v.rx[i] * k; q.qy[i] = v.ry[i] * k; q.qz[i] = v.rz[i] * k; q.qw[i] = Math.cos(a / 2); }
        for (const k of ["rx", "ry", "rz"]) delete v[k];
        Object.assign(v, q); say("姿态是旋转向量，已换算成四元数");
      } else if (!v.qw) { const n = v.x.length; Object.assign(v, { qx: new Float64Array(n), qy: new Float64Array(n), qz: new Float64Array(n), qw: new Float64Array(n).fill(1) }); s.no_rotation = true; say("没有姿态列，只能看位置"); }
    }
  }

  const base = (f) => f.name.split(/[\\/]/).pop();
  /** A name for files that came without a manifest: their folder, what their names share, or when they were written. */
  function named(files) {
    const folder = files.map((f) => (f.webkitRelativePath || f.folder || "").split("/").slice(-2, -1)[0]).find(Boolean);
    if (folder) return folder;
    const names = files.map((f) => base(f).replace(/\.[^.]+$/, "")), n = names[0].length, same = names.length > 1 ? names[0].slice(0, Array.from({ length: n + 1 }, (_, k) => n - k).find((k) => names.every((x) => x.slice(0, k) === names[0].slice(0, k)))).replace(/[_\-. ]+$/, "") : names[0];
    if (same.length >= 4 && !/^(ego|exo|imu|left|right|camera|video|pose|ee_pose|gripper)/i.test(same)) return same;
    const first = Math.min(...files.map((f) => f.lastModified || Infinity));
    if (!(first < Infinity)) return names[0];
    const d = new Date(first), p = (x) => String(x).padStart(2, "0");
    return `REC-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }
  /** The files of a recording and those that are added to it. A file of the same name takes the place of the old one. */
  function join(old, more) { const by = new Map(more.map((f) => [base(f), f])); return old.map((f) => { const g = by.get(base(f)); by.delete(base(f)); return g || f; }).concat([...by.values()]); }
  /** files: File objects (or anything with name, size, slice, text). Returns a recording that recording.js can finish. */
  async function read(files, opt) {
    const notes = [], streams = [], rec = { id: "", origin: "", meta: {}, calibration: null, annotation: null, clocks: {} }, seen = new Set();
    let manifest = null;
    const docs = [];
    for (const f of files) if (/\.json$/i.test(f.name)) {
      let j;
      try { j = JSON.parse((await f.text()).replace(/^\ufeff/, "")); } catch (e) { notes.push(`${base(f)}：不是有效的 JSON，没有导入（${e.message}）`); continue; }
      docs.push([base(f), j]);
    }
    for (const [name, j] of docs) {
      if (Array.isArray(j.files) && (/recording/.test(j.schema || "") || j.recording_id)) manifest = j;
      else if (j.cameras && typeof j.cameras === "object") rec.calibration = { file: name, ...j };
      else if (Array.isArray(j.segments) || /annotation/i.test(j.schema || "")) rec.annotation = { file: name, ...j };
      else notes.push(`${name}：不是标定、标注或录制清单，没有导入`);
    }
    const listed = new Map((manifest ? manifest.files : []).map((x) => [x.file, x]));
    for (const f of files) {
      const name = base(f), info = listed.get(name) || {};
      if (/\.csv$|\.tsv$|\.txt$/i.test(name)) {
        const { out, notes: more } = streamsOf(T.parse(await f.text()), name);
        notes.push(...more);
        for (const s of out) if (info.clock) s.clock = info.clock;
        streams.push(...out);
      } else if (VIDEO.test(name)) {
        const role = info.role || camera(name), p = await mp4.probe(f).catch(() => null), s = { id: `video:${role}`, kind: "video", role, label: label("video", role), file: name, order_errors: 0, invalid: 0, video: { blob: f } };
        if (p) {
          Object.assign(s.video, { width: p.width, height: p.height, codec: p.codec, probe: p }); s.t = p.frames; s.rows = p.frames.length;
          if (p.lost) { notes.push(`${name}：文件不完整。目录里写了 ${p.frames.length + p.lost} 帧，文件里只有前 ${p.frames.length} 帧的数据，多半是录制中断或没有传完`); if (!p.frames.length) continue; }
        }
        else {
          const v = opt && opt.videoInfo ? await opt.videoInfo(f) : null;
          if (!v) { notes.push(`${name}：打不开这个视频，没有导入。文件不完整，或者浏览器不支持这种编码`); continue; }
          Object.assign(s.video, v); s.t = Float64Array.of(0, v.duration); s.rows = 0; s.no_table = true;
          notes.push(`${name}：读不到每帧的时间，不能检查丢帧，逐帧查看按 30 帧/秒估算`);
        }
        if (!listed.has(name) && role === "other") notes.push(`${name}：从文件名看不出是哪路相机，选中它以后在“检查”里指定`);
        if (info.clock) s.clock = info.clock;
        streams.push(s);
      } else if (!/\.json$/i.test(name)) notes.push(`${name}：不支持这种文件`);
    }
    for (const s of streams) { const id = s.id; let k = 2; while (seen.has(s.id)) s.id = `${id}#${k++}`; if (s.id !== id) s.label += ` ${s.id.split("#")[1]}`; seen.add(s.id); }
    if (manifest) {
      Object.assign(rec, { id: manifest.recording_id || "", origin: manifest.origin || "", meta: manifest });
      for (const x of manifest.files) if (!files.some((f) => base(f) === x.file)) notes.push(`清单里有 ${x.file}，但没有找到这个文件`);
    }
    if (!rec.id) rec.id = (rec.annotation && rec.annotation.recording_id) || (streams.length ? (opt && opt.id) || named(files) : "");
    return { ...rec, streams, notes };
  }
  return { read, join, base, streamsOf, camera, side, label, KIND_ZH, ROLE_ZH };
});
