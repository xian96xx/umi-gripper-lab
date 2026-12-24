/* Sensor clocks for the preview. Each channel samples on its own grid and stamps with its own
 * clock: stamp = true time + fixed offset + drift + jitter. Deterministic, seeded, Synthetic. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).clock = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const CHANNELS = [
    { id: "ego_rgb", label: "Ego 头戴 RGB", hz: 30, board: "ego", offset: 1.6, jitter: 0.9 },
    { id: "exo_rgb", label: "Exo 外置 RGB", hz: 30, board: "exo", offset: -2.1, jitter: 0.9 },
    { id: "l_rgb", label: "左爪 RGB", hz: 30, board: "left", offset: 0.0, jitter: 0.6 },
    { id: "l_slam_l", label: "左爪 SLAM-L", hz: 60, board: "left", offset: 0.4, jitter: 0.4 },
    { id: "l_slam_r", label: "左爪 SLAM-R", hz: 60, board: "left", offset: 0.5, jitter: 0.4 },
    { id: "l_enc", label: "左爪编码器", hz: 100, board: "left", offset: 1.8, jitter: 0.7 },
    { id: "r_rgb", label: "右爪 RGB", hz: 30, board: "right", offset: 0.7, jitter: 0.6 },
    { id: "r_slam_l", label: "右爪 SLAM-L", hz: 60, board: "right", offset: 1.0, jitter: 0.4 },
    { id: "r_slam_r", label: "右爪 SLAM-R", hz: 60, board: "right", offset: 1.1, jitter: 0.4 },
    { id: "r_enc", label: "右爪编码器", hz: 100, board: "right", offset: 2.6, jitter: 0.7 },
  ];
  function hash01(a, b) {
    let h = (Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35)) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  }
  const gauss = (a, b) => Math.sqrt(-2 * Math.log(1 - hash01(a, b))) * Math.cos(2 * Math.PI * hash01(b, a + 17));

  /** Latest sample of every channel at time tSec. boardLagMs: { right: 68 } shifts one board's clock. */
  function read(tSec, boardLagMs) {
    const lag = boardLagMs || {};
    return CHANNELS.map((c, ci) => {
      const k = Math.max(0, Math.floor(tSec * c.hz + 1e-9));
      const trueMs = (k / c.hz) * 1000;
      const errorMs = c.offset + (lag[c.board] || 0) + c.jitter * gauss(ci + 1, k + 1);
      return { id: c.id, label: c.label, hz: c.hz, board: c.board, frame: k, stampMs: trueMs + errorMs, errorMs };
    });
  }
  /** Largest disagreement between any two clocks: what a consumer sees when pairing frames by stamp. */
  function spreadMs(readings) {
    const e = readings.map((r) => r.errorMs);
    return Math.max(...e) - Math.min(...e);
  }
  return { CHANNELS, read, spreadMs };
});
