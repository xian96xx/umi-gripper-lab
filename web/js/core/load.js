/* Loads a script file when it is needed: data that only one page reads, and the sample recording. Works from a web address and from a double-clicked
 * file, where fetch() is not allowed. A file is loaded once; one that failed is asked for again the next time. */
(function () {
  "use strict";
  const EDL = (window.EDL = window.EDL || {}), asked = new Map();
  EDL.load = function (src) {
    if (!asked.has(src)) asked.set(src, new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = src; s.onload = () => ok(); s.onerror = () => { asked.delete(src); s.remove(); no(new Error(`${src} 没有下载成功`)); };
      document.head.appendChild(s);
    }));
    return asked.get(src);
  };
})();
