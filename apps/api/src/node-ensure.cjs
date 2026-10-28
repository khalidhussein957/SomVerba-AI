// PDF.js's fake worker is statically bundled; no filesystem loader is needed.
module.exports = function (_dependencies, callback) { callback(); };
