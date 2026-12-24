/* Tasks and episodes shared by the pages. The sample stays as shipped; what the user adds or changes is kept in the browser. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api; else (root.EDL = root.EDL || {}).createLibrary = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const KEY = "umi_lab_library_v1";
  return function createLibrary({ sample, storage }) {
    let mine = { tasks: null, episodes: {} };
    const listeners = [];
    try { const x = JSON.parse(storage.getItem(KEY) || "null"); if (x && x.episodes) mine = { ...mine, ...x }; } catch (_) { /* nothing usable stored */ }
    function changed() { let ok = true; try { storage.setItem(KEY, JSON.stringify(mine)); } catch (_) { ok = false; } listeners.forEach((f) => f()); return ok; }
    return {
      tasks: () => mine.tasks || sample.tasks,
      episodes: () => [...sample.episodes.filter((e) => !mine.episodes[e.episode_id]), ...Object.values(mine.episodes)],
      /** Adds or replaces an episode. Returns true when it was there already. */
      putEpisode(e) { const again = !!mine.episodes[e.episode_id] || sample.episodes.some((x) => x.episode_id === e.episode_id); mine.episodes[e.episode_id] = e; changed(); return again; },
      on(f) { listeners.push(f); },
    };
  };
});
