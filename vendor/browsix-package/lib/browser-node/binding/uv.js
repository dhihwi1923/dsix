'use strict';
var constants = require('./constants');
exports.UV_EOF = -0xfff;
exports.UV_EAGAIN = constants.EAGAIN;
exports.UV_EMFILE = constants.EMFILE;
exports.UV_ENFILE = constants.ENFILE;
exports.UV_ENOENT = constants.ENOENT;
exports.UV_IGNORE = 0x00;
exports.UV_CREATE_PIPE = 0x01;
exports.UV_INHERIT_FD = 0x02;
exports.UV_INHERIT_STREAM = 0x04;
exports.UV_READABLE_PIPE = 0x10;
exports.UV_WRITABLE_PIPE = 0x20;
exports.UV_PROCESS_SETUID = (1 << 0);
exports.UV_PROCESS_SETGID = (1 << 1);
exports.UV_PROCESS_WINDOWS_VERBATIM_ARGUMENTS = (1 << 2);
exports.UV_PROCESS_DETACHED = (1 << 3);
exports.UV_PROCESS_WINDOWS_HIDE = (1 << 4);
function errname(arg) {
    return '' + arg;
}
exports.errname = errname;
