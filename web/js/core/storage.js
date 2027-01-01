/* Where the pages keep what people did here. With ?demo in the address everything stays in memory: the demo starts from the shipped sample and never touches anybody's work. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), held = new Map();
  const memory = { getItem: (k) => (held.has(k) ? held.get(k) : null), setItem: (k, v) => { held.set(k, String(v)); }, removeItem: (k) => { held.delete(k); } };
  const blocked = { getItem: () => null, setItem() { throw new Error("storage blocked"); }, removeItem() {} };
  EDL.demo = /^\?demo\b/.test(window.location.search);
  EDL.storage = EDL.demo ? memory : (() => { try { return window.localStorage || blocked; } catch (_) { return blocked; } })();
})();
