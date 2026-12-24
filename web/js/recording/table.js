/* Reads CSV from any recorder: delimiter, header, time unit, one row per hand or one column per hand. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else (root.EDL = root.EDL || {}).table = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** Rows of text cells. Handles quotes, a byte-order mark and the delimiters , ; and tab. */
  function parse(text) {
    const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const line = s.slice(0, (s.indexOf("\n") + 1 || s.length + 1) - 1), count = (d) => line.split(d).length;
    const delim = [",", "\t", ";"].reduce((a, d) => (count(d) > count(a) ? d : a));
    let rows;
    if (!s.includes('"')) rows = s.split(/\r\n|\n|\r/).filter((l) => l.trim()).map((l) => l.split(delim));
    else {
      rows = [];
      let row = [], cell = "", quoted = false;
      for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
        else if (c === '"') quoted = true;
        else if (c === delim) { row.push(cell); cell = ""; }
        else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
        else cell += c;
      }
      if (cell || row.length) { row.push(cell); rows.push(row); }
      rows = rows.filter((r) => r.some((v) => v.trim()));
    }
    const head = (rows.shift() || []).map((h) => h.trim());
    return { head, rows };
  }
  const number = (v) => { const s = v == null ? "" : String(v).trim(); return s === "" ? NaN : Number(s); };

  const median = (a) => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  /** Seconds per unit of a time column: from the name if it says so, otherwise from the usual step between samples. */
  function timeUnit(name, values) {
    const m = /(?:_|\b|\()(ns|us|µs|ms|s|sec|seconds?|nanoseconds?|milliseconds?|microseconds?)\)?$/i.exec(name.trim());
    if (m) { const u = m[1].toLowerCase(); return /^n/.test(u) ? 1e-9 : /^(u|µ|micro)/.test(u) ? 1e-6 : /^(ms|milli)/.test(u) ? 1e-3 : 1; }
    const d = [];
    for (let i = 1; i < values.length && d.length < 4000; i++) { const x = Math.abs(values[i] - values[i - 1]); if (x > 0) d.push(x); }
    const step = median(d);
    return !(step > 0.5) ? 1 : step < 150 ? 1e-3 : step < 1.5e5 ? 1e-6 : 1e-9;
  }
  return { parse, number, median, timeUnit };
});
