/* Loads a script file when it is needed: data that only one page reads, and the sample recording. Works from a web address and from a double-clicked
 * file, where fetch() is not allowed. A file is loaded once; one that failed is asked for again the next time.
 * index.html puts the version behind every address. It is passed on here, so a browser that still keeps files of an older version never mixes the two. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), asked = new Map(), version = new URL(document.currentScript.src).search;
  EDL.address = (src) => src + version;
  EDL.load = function (src) {
    if (!asked.has(src)) asked.set(src, new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = EDL.address(src); s.onload = () => ok(); s.onerror = () => { asked.delete(src); s.remove(); no(new Error(`${src} 没有下载成功`)); };
      document.head.appendChild(s);
    }));
    return asked.get(src);
  };
})();
