#!/usr/bin/env node
// Patch the browser-node bundle at build time.
//
// browsix@0.9.2 ships a stubbed `binding/buffer.js`: `createFromString`
// only prints "TODO: createFromString" and returns undefined.  Node's
// Buffer constructor takes that shortcut for every string whose encoded
// length is >= Buffer.poolSize/2 (4 KiB), so *any* program that writes a
// large string at once dies with a confusing
// "TypedArray.prototype.length called on incompatible receiver" thrown
// from stream.write().  In practice: `cut -c1-5 /usr/bin/node` used to be
// killed by SIGHUP because the worker crashed.
//
// We fix it here rather than in vendor/ so that the vendored package
// stays a pristine copy of the npm tarball.
//
// Usage: node scripts/patch-node.mjs <browser-node.js> <out.js>

import fs from 'node:fs';

const [, , inPath, outPath] = process.argv;
if (!inPath || !outPath) {
  console.error('usage: patch-node.mjs <browser-node.js> <out.js>');
  process.exit(2);
}

let src = fs.readFileSync(inPath, 'utf8');
let applied = 0;

function replaceOnce(needle, replacement, label) {
  const at = src.indexOf(needle);
  if (at < 0) {
    console.error(`\nERROR: patch-node: anchor not found: ${label}`);
    process.exit(1);
  }
  if (src.indexOf(needle, at + needle.length) >= 0) {
    console.error(`\nERROR: patch-node: anchor is not unique: ${label}`);
    process.exit(1);
  }
  src = src.slice(0, at) + replacement + src.slice(at + needle.length);
  applied++;
}

// 1. remember Buffer.prototype, so createFromString can brand its result
replaceOnce(
  `function setupBufferJS(prototype, bindingObj) {
    bindingObj.flags = [0];`,
  `var __bufferProto = null;
function setupBufferJS(prototype, bindingObj) {
    __bufferProto = prototype;
    bindingObj.flags = [0];`,
  'setupBufferJS');

// 2. implement createFromString for the encodings this system can see
replaceOnce(
  `function createFromString(str, encoding) {
    console.log('TODO: createFromString');
}`,
  `function __bytesFromString(str, encoding) {
    var i, c, out = [];
    str = String(str);
    if (typeof encoding !== 'string' || encoding === '')
        encoding = 'utf8';
    switch (encoding.toLowerCase()) {
    case 'utf8': case 'utf-8':
        return utf8ToBytes(str);
    case 'ascii':
        for (i = 0; i < str.length; i++)
            out.push(str.charCodeAt(i) & 0x7F);
        return out;
    case 'latin1': case 'binary': case 'raw': case 'raws':
        for (i = 0; i < str.length; i++)
            out.push(str.charCodeAt(i) & 0xFF);
        return out;
    case 'utf16le': case 'utf-16le': case 'ucs2': case 'ucs-2':
        for (i = 0; i < str.length; i++) {
            c = str.charCodeAt(i);
            out.push(c & 0xFF, c >>> 8);
        }
        return out;
    case 'hex':
        for (i = 0; i + 1 < str.length; i += 2)
            out.push(parseInt(str.substr(i, 2), 16) & 0xFF);
        return out;
    case 'base64':
        var bin = typeof atob === 'function' ? atob(str) : '';
        for (i = 0; i < bin.length; i++)
            out.push(bin.charCodeAt(i) & 0xFF);
        return out;
    default:
        throw new TypeError('Unknown encoding: ' + encoding);
    }
}
function createFromString(str, encoding) {
    var bytes = __bytesFromString(str, encoding);
    var buf = new Uint8Array(bytes.length);
    for (var i = 0; i < bytes.length; i++)
        buf[i] = bytes[i];
    Object.setPrototypeOf(buf, __bufferProto);
    return buf;
}`,
  'createFromString');

// 3. same class of bug for `new Buffer(arrayBuffer)`
replaceOnce(
  `function createFromArrayBuffer(obj) {
    console.log('TODO: createFromArrayBuffer');
}`,
  `function createFromArrayBuffer(obj) {
    var view = obj instanceof Uint8Array ? obj : new Uint8Array(obj);
    var buf = new Uint8Array(view.length);
    for (var i = 0; i < view.length; i++)
        buf[i] = view[i];
    Object.setPrototypeOf(buf, __bufferProto);
    return buf;
}`,
  'createFromArrayBuffer');

// 4. PATH lookup: the kernel reports a failed open() as a BrowserFS
//    ApiError ({errno:-2}), not as the bare number node's spawn compares
//    against, so the "try the next PATH entry" branch was never taken.
//    With PATH=/usr/bin it never mattered (first entry hit); with
//    /usr/local/bin in front, `time sleep` became "not found".
replaceOnce(
  `                if (err === -ENOENT && cmds.length) {`,
  `                if (cmds.length && (err === -ENOENT || (err && (err.code === 'ENOENT' || Math.abs(err.errno) === ENOENT)))) {`,
  'spawn PATH retry');

// 5. fork() emulation, exposed as require('browsix-fork').
//    A JavaScript heap cannot be copied, so the child is a fresh process
//    running the same program from the top: it returns 0 there, and the
//    parent gets the child's pid.  Off unless BROWSIX_FORK=1.
replaceOnce(
  `function _require(moduleName) {`,
  `var modFork = (function () {
    var children = {};
    var api = { count: 0, pid: 0 };
    // Which fork() call this process is: the child re-executes the whole
    // program, so it has to know after how many fork() calls it starts
    // being the child.  Read lazily -- process.env is filled in by the
    // runtime's init(), which runs after this module is evaluated.
    var target = -1, targetReady = false;
    function initTarget() {
        if (targetReady) return;
        targetReady = true;
        target = parseInt(process.env.BROWSIX_FORK_INDEX || '-1', 10);
        if (target >= 0) delete process.env.BROWSIX_FORK_INDEX;
    }

    api.fork = function (opts) {
        initTarget();
        var n = api.count++;
        if (target >= 0 && n === target) {
            // process.exit() in this runtime does not stop the current
            // turn, so guard against the child running on to the next
            // fork() and spawning a duplicate grandchild
            api._isChild = true;
            return 0;
        }
        if (api._isChild) {
            api.error = 'fork: this process is already the child; call exit()';
            return -1;
        }
        if (target >= 0 && n < target)
            return 100000 + n;          // pretending: this call was the parent's
        var v = process.env.BROWSIX_FORK;
        if (!(v === '1' || v === 'yes' || v === 'true' || (opts && opts.force))) {
            api.error = 'fork: disabled -- set BROWSIX_FORK=1 to enable the emulation';
            return -1;
        }
        var cp = _require('child_process');
        var argv = process.argv.slice(1);
        if (!argv.length) { api.error = 'fork: nothing to re-execute'; return -1; }
        var env = {};
        for (var k in process.env) env[k] = process.env[k];
        env.BROWSIX_FORK_INDEX = String(n);
        try {
            var child = cp.spawn(argv[0], argv.slice(1), { stdio: [0, 1, 2], env: env });
            var pid = child.pid;
            if (pid === undefined || pid === null) {
                api._next = (api._next || 0) + 1;
                pid = 100000 + api._next;
            }
            children[pid] = child;
            return pid;
        } catch (e) {
            api.error = 'fork: ' + (e && e.message ? e.message : e);
            return -1;
        }
    };
    // waitpid(pid, cb); pid < 0 waits for any child.  The status is
    // decoded like wait(2):  code >= 0 for a normal exit,
    // 128 + signal for a signal death.
    // waitpid(pid, cb) / waitpid(-1, cb): (-1) returns the first child that
    // exits *and has not been reported yet*, like a shell's wait.
    api.waitpid = function (pid, cb) {
        var keys = (pid < 0)
            ? Object.keys(children).filter(function (k) { return !children[k]._reaped; })
            : [String(pid)];
        if (!keys.length) { cb(-1, 0); return; }
        var done = false;
        function report(k, code, signal) {
            if (done) return;
            done = true;
            var c = children[k];
            if (c) c._reaped = true;
            if (signal) return cb(-1, 128 + signal);
            cb(code === null || code === undefined ? -1 : code, 0);
        }
        var pending = keys.length;
        keys.forEach(function (k) {
            var c = children[k];
            if (!c) { if (--pending === 0) report(k, -1, 0); return; }
            if (c.exitCode !== undefined && c.exitCode !== null)
                return report(k, c.exitCode, 0);
            c.on('exit', function (code, signal) { report(k, code, signal); });
        });
    };
    // kill a forked child through the kernel's /proc/kill
    api.kill = function (pid, sig) {
        var fs = _require('fs');
        fs.writeFile('/proc/kill', String(pid) + ' ' + (sig === undefined ? 15 : sig), function () {});
        return 0;
    };
    return api;
})();
function _require(moduleName) {`,
  `var modFork = (function () {
    var children = {};
    var api = {};
    api.fork = function (opts) {
        if (process.env.BROWSIX_FORK_CHILD === '1') {
            delete process.env.BROWSIX_FORK_CHILD;
            return 0;
        }
        var v = process.env.BROWSIX_FORK;
        if (!(v === '1' || v === 'yes' || v === 'true' || (opts && opts.force))) {
            api.error = 'fork: disabled -- set BROWSIX_FORK=1 to enable the emulation';
            return -1;
        }
        var cp = _require('child_process');
        var argv = process.argv.slice(1);
        if (!argv.length) { api.error = 'fork: nothing to re-execute'; return -1; }
        var env = {};
        for (var k in process.env) env[k] = process.env[k];
        env.BROWSIX_FORK_CHILD = '1';
        try {
            var child = cp.spawn(argv[0], argv.slice(1), { stdio: [0, 1, 2], env: env });
            // browser-node fills in .pid asynchronously; fall back to a
            // local counter so the caller always gets a usable value
            var pid = child.pid;
            if (pid === undefined || pid === null) {
                api._next = (api._next || 0) + 1;
                pid = 100000 + api._next;
            }
            children[pid] = child;
            return pid;
        } catch (e) {
            api.error = 'fork: ' + (e && e.message ? e.message : e);
            return -1;
        }
    };
    api.waitpid = function (pid, cb) {
        var c = children[pid];
        if (!c) return cb({ code: -1, signal: 0 });
        c.on('exit', function (code, signal) { cb({ code: code, signal: signal }); });
    };
    return api;
})();
function _require(moduleName) {`,
  'fork module');

replaceOnce(
  `        case 'node-priority':
            return modPriority;`,
  `        case 'node-priority':
            return modPriority;
        case 'browsix-fork':
            return modFork;`,
  'fork module registration');

// 6. process.cwd(): the kernel hands back the directory as raw bytes, so
//    cwd() returned a byte array ("47,116,109,112") instead of "/tmp".
replaceOnce(
  `            _this.pwd = cwd;`,
  `            _this.pwd = (typeof cwd === 'string') ? cwd : (function (bytes) {
                var out = '';
                for (var i = 0; i < bytes.length && bytes[i] !== 0; i++)
                    out += String.fromCharCode(bytes[i]);
                return out;
            })(cwd);`,
  'cwd decoding');

// 7. chmod/chown/symlink/link/readlink bindings.  node's fs module has
//    them all, but browsix's binding layer never grew the functions they
//    call, so `fs.chmod()` died with "binding.chmod is not a function".
//    The kernel side exists (see src/kernel/fsmeta.ts); this is the
//    plumbing.  The sync variants are not supported in a worker at all
//    (there is no synchronous channel for JS programs), and say so.
replaceOnce(
  `function readdir(path, req) {
    syscall_1.syscall.readdir(path, req.complete.bind(req));
}
exports.readdir = readdir;`,
  `function readdir(path, req) {
    syscall_1.syscall.readdir(path, req.complete.bind(req));
}
exports.readdir = readdir;
function needReq(name, req) {
    if (!req) throw new Error(name + 'Sync is not available in the browser runtime');
    return req;
}
function chmod(path, mode, req) {
    syscall_1.syscall.chmod(path, mode, needReq('chmod', req).complete.bind(req));
}
exports.chmod = chmod;
function fchmod(fd, mode, req) {
    syscall_1.syscall.fchmod(fd, mode, needReq('fchmod', req).complete.bind(req));
}
exports.fchmod = fchmod;
function chown(path, uid, gid, req) {
    syscall_1.syscall.chown(path, uid, gid, needReq('chown', req).complete.bind(req));
}
exports.chown = chown;
function fchown(fd, uid, gid, req) {
    syscall_1.syscall.fchown(fd, uid, gid, needReq('fchown', req).complete.bind(req));
}
exports.fchown = fchown;
function symlink(dest, path, type, req) {
    if (req === undefined && typeof type === 'object') { req = type; type = null; }
    syscall_1.syscall.symlink(dest, path, needReq('symlink', req).complete.bind(req));
}
exports.symlink = symlink;
function rename(oldPath, newPath, req) {
    syscall_1.syscall.rename(oldPath, newPath, needReq('rename', req).complete.bind(req));
}
exports.rename = rename;
function link(srcpath, dstpath, req) {
    syscall_1.syscall.link(srcpath, dstpath, needReq('link', req).complete.bind(req));
}
exports.link = link;
function readlink(path, req) {
    syscall_1.syscall.readlink(path, function (err, buf) {
        if (err) { req.complete(err); return; }
        var s = '';
        for (var i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
        req.complete(null, s);
    });
}
exports.readlink = function (path, req) {
    needReq('readlink', req);
    return readlink(path, req);
};`,
  'fs property bindings');

replaceOnce(
  `    USyscalls.prototype.readdir = function (path, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'readdir', path);
    };`,
  `    USyscalls.prototype.readdir = function (path, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'readdir', path);
    };
    USyscalls.prototype.chmod = function (path, mode, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'chmod', path, mode);
    };
    USyscalls.prototype.fchmod = function (fd, mode, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'fchmod', fd, mode);
    };
    USyscalls.prototype.chown = function (path, uid, gid, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'chown', path, uid, gid);
    };
    USyscalls.prototype.fchown = function (fd, uid, gid, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'fchown', fd, uid, gid);
    };
    USyscalls.prototype.symlink = function (target, path, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'symlink', target, path);
    };
    USyscalls.prototype.link = function (oldpath, newpath, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'link', oldpath, newpath);
    };
    USyscalls.prototype.rename = function (oldPath, newPath, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'rename', oldPath, newPath);
    };`,
  'usyscalls property methods');

// 8. mkdir(2) lost its mode: the user-side call posted only the path, so
//    the kernel always saw `undefined` and created 0755 directories (and,
//    with a broken umask, unusable ones).
replaceOnce(
  `    USyscalls.prototype.mkdir = function (path, mode, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'mkdir', path);
    };`,
  `    USyscalls.prototype.mkdir = function (path, mode, cb) {
        var msgId = this.nextMsgId();
        this.outstanding[msgId] = cb;
        this.post(msgId, 'mkdir', path, mode);
    };`,
  'mkdir mode');

// 9. stat()'s error carried no errno.  statFinished() turned every
//    negative return into `new Error('FS error')` and only labelled
//    ENOENT, so a program that stats a path it may not read (EACCES, the
//    common case now that modes are enforced) printed "I/O error".
replaceOnce(
  `    if (err) {
        if (typeof err === 'number') {
            var nerr = err;
            err = new Error('FS error');
            if (nerr === -constants.ENOENT) {
                err.code = 'ENOENT';
            }
        }
        req.complete(err, null);
        return;
    }`,
  `    if (err) {
        if (typeof err === 'number') {
            var nerr = err;
            err = new Error('FS error');
            err.errno = nerr;
            var __CODES = {2:'ENOENT',9:'EBADF',13:'EACCES',17:'EEXIST',20:'ENOTDIR',
                21:'EISDIR',22:'EINVAL',28:'ENOSPC',32:'EPIPE',40:'ELOOP'};
            var __code = __CODES[-nerr];
            if (__code) err.code = __code;
        }
        req.complete(err, null);
        return;
    }`,
  'stat errno');

// A malformed patch must fail the build, not the browser.
try {
  new Function(src);
} catch (e) {
  console.error('\nERROR: patch-node: patched bundle does not parse: ' + e.message);
  process.exit(1);
}

fs.writeFileSync(outPath, src, { mode: 0o755 });
console.log(`  patched browser-node (${applied} sites)`);
