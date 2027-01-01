/* A file whose end is still on its way. Its name, its size and its first bytes are there at once, which is enough to read the table of frames of an MP4;
 * whoever reads further waits for the rest. The importer and the decoder use it like a File. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api; else (root.EDL = root.EDL || {}).ArrivingFile = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  return class ArrivingFile {
    /** head: the first bytes. rest: a promise of the others. size: of the whole file. */
    constructor({ name, type, size, head, rest }) {
      Object.assign(this, { name, type, size, head, here: false });
      this.all = rest.then((tail) => {
        if (head.length + tail.length !== size) throw new Error(`${name} 不完整`);
        this.here = true;
        return new Blob([head, tail], { type });
      });
      this.all.catch(() => { /* whoever waits for the file hears about it */ });
    }
    whole() { return this.all; }
    slice(from, to) { return { arrayBuffer: async () => (to <= this.head.length ? this.head.slice(from, to).buffer : (await this.all).slice(from, to).arrayBuffer()) }; }
  };
});
