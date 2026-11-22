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

// A malformed patch must fail the build, not the browser.
try {
  new Function(src);
} catch (e) {
  console.error('\nERROR: patch-node: patched bundle does not parse: ' + e.message);
  process.exit(1);
}

fs.writeFileSync(outPath, src, { mode: 0o755 });
console.log(`  patched browser-node (${applied} sites)`);
