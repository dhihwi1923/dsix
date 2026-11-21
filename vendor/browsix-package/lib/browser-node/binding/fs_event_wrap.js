'use strict';
var FSEvent = (function () {
    function FSEvent() {
        this.onchange = undefined;
        this.onstop = undefined;
    }
    FSEvent.prototype.start = function (filename, persistent, recursive) {
    };
    FSEvent.prototype.stop = function () {
    };
    FSEvent.prototype.close = function () {
    };
    return FSEvent;
}());
exports.FSEvent = FSEvent;
