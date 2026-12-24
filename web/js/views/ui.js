/* Small DOM helpers shared by the views. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), { esc } = EDL.fmt;
  const $ = (id) => document.getElementById(id);

  /** Buttons that act as one choice. Returns a function that changes the choice without firing onPick. */
  function segmented(box, attr, onPick) {
    const show = (v) => box.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset[attr] === v)));
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      show(b.dataset[attr]);
      onPick(b.dataset[attr]);
    });
    return show;
  }
  /** Replaces the content of a box and keeps the focus, the text cursor, the scroll position and the opened explanations. */
  function refill(box, html) {
    const mark = (x) => x.id || JSON.stringify([x.tagName, { ...x.dataset }]), on = box.contains(document.activeElement) ? document.activeElement : null, key = on && mark(on), top = box.scrollTop;
    let cursor = null; try { cursor = on && on.selectionStart != null ? [on.selectionStart, on.selectionEnd] : null; } catch (_) { /* this kind of input has no cursor */ }
    const open = [...box.querySelectorAll("details.how")].map((d) => d.open);
    box.innerHTML = html; [...box.querySelectorAll("details.how")].forEach((d, i) => { d.open = !!open[i]; }); box.scrollTop = top;
    const next = key && [...box.querySelectorAll("input, select, textarea, button, summary")].find((x) => mark(x) === key);
    if (next) { next.focus({ preventScroll: true }); if (cursor) try { next.setSelectionRange(...cursor); } catch (_) { /* same */ } }
  }
  const options = (sel, items) => { sel.innerHTML = items.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(""); };

  /** Play button, scrub bar with event marks, clock and speed. */
  class Timeline {
    constructor(box, { onPlay, onSeek, onSpeed }) {
      box.innerHTML = `<button class="btn play" type="button" aria-label="播放或暂停">暂停</button>
        <div class="scrub"><div class="marks"></div><input type="range" min="0" max="1" step="0.01" value="0" aria-label="时间" /></div>
        <span class="mono clock"></span>
        <select aria-label="播放速度"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select>`;
      this.box = box; this.btn = box.querySelector(".play"); this.range = box.querySelector("input"); this.marks = box.querySelector(".marks"); this.clock = box.querySelector(".clock");
      this.btn.addEventListener("click", () => onPlay(this.btn.dataset.on !== "1"));
      this.range.addEventListener("input", () => onSeek(Number(this.range.value)));
      box.querySelector("select").addEventListener("change", (e) => onSpeed(Number(e.target.value)));
      this.onSeek = onSeek;
    }
    playing(on) { this.btn.dataset.on = on ? "1" : ""; this.btn.textContent = on ? "暂停" : "播放"; }
    /** marks: [{ t, label, bad }] */
    load(duration, marks) {
      this.duration = duration; this.range.max = duration;
      this.marks.innerHTML = marks.map((m) => `<i class="${m.bad ? "bad" : ""}" style="left:${(100 * m.t) / duration}%" title="${esc(`${m.t.toFixed(2)}s ${m.label}`)}"></i>`).join("");
    }
    time(t) { if (document.activeElement !== this.range || !this.range.matches(":active")) this.range.value = t; this.clock.textContent = `${t.toFixed(2)} / ${this.duration.toFixed(2)} s`; }
  }

  const reached = (phase, done) => (done ? 99 : EDL.TaskFSM.PHASES.indexOf(phase));
  /** The eight phases as one strip. */
  function phaseStrip(phase, done) {
    const at = reached(phase, done);
    return `<ol class="phases">${EDL.TaskFSM.PHASES.map((p, i) => `<li class="${i < at ? "past" : i === at ? "now" : ""}">${EDL.TaskFSM.PHASE_ZH[p]}</li>`).join("")}</ol>`;
  }
  const eventName = (e) => EDL.TaskFSM.EVENT_ZH[e.event] || e.event;
  const eventDetail = (e) => (e.shift_mm ? ` ${e.shift_mm} mm` : e.fall_mm ? ` 落差 ${e.fall_mm} mm` : e.n ? ` 第 ${e.n} 次` : "");
  const isFault = (e) => EDL.TaskFSM.FAULTS.includes(e.event);
  function eventList(events) {
    return `<ol class="events">${events.map((e) => `<li><button type="button" data-t="${e.t}" class="${isFault(e) ? "bad" : ""}"><span class="mono">${e.t.toFixed(2)}s</span> ${eventName(e)}${eventDetail(e)}</button></li>`).join("")}</ol>`;
  }
  EDL.ui = { $, segmented, refill, options, Timeline, phaseStrip, eventList, eventName, eventDetail, isFault };
})();
