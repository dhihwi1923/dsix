'use strict';
var nowFn;
if (typeof performance !== 'undefined') {
    nowFn = performance.now.bind(performance);
}
else {
    nowFn = function () {
        var _a = process.hrtime(), sec = _a[0], nanosec = _a[1];
        return sec * 1e3 + nanosec / 1e6;
    };
}
var Timer = (function () {
    function Timer() {
    }
    Timer.now = function () {
        return nowFn();
    };
    Timer.prototype.start = function (msecs) {
        console.trace('TODO: someone wants a start');
        return 0;
    };
    Timer.prototype.stop = function () {
        console.trace('TODO: someone wants a stop');
        return 0;
    };
    Timer.prototype.close = function () {
        console.trace('TODO: someone wants a close');
    };
    Timer.prototype.ref = function () { };
    Timer.prototype.unref = function () { };
    return Timer;
}());
exports.Timer = Timer;
