'use strict';
if (typeof performance !== 'undefined') {
    exports.now = performance.now.bind(performance);
}
else {
    exports.now = function () {
        var _a = process.hrtime(), sec = _a[0], nanosec = _a[1];
        return sec * 1e3 + nanosec / 1e6;
    };
}
