#!/usr/bin/env node
// Patch the bundled BrowserFS XHR reader.
//
// browserfs@0.5 reads files with a synchronous XHR and then does
// `writeUInt8(responseText.charCodeAt(i), i)`.  The `charset=x-user-defined`
// trick that is supposed to make charCodeAt() return raw bytes is not
// honoured in a Worker, so a UTF-8 file is decoded to code points: the
// buffer is sized in bytes but filled in characters, and any code point
// above 255 throws ("value is out of bounds").  The result is a file whose
// tail is NUL bytes -- /etc/motd lost everything after its em dash.
//
// Ask for an ArrayBuffer instead and copy the bytes.
//
// Usage: node scripts/patch-fs.mjs <kernel.js>

import fs from 'node:fs';

const [, , file] = process.argv;
if (!file) {
	console.error('usage: patch-fs.mjs <kernel.js>');
	process.exit(2);
}

let src = fs.readFileSync(file, 'utf8');

const search = `function syncDownloadFileModern(p, type) {
              var req = new XMLHttpRequest();
              req.open("GET", p, false);
              var data = null;
              var err = null;
              req.overrideMimeType("text/plain; charset=x-user-defined");`;

const replacement = `function syncDownloadFileModern(p, type) {
              var req = new XMLHttpRequest();
              req.open("GET", p, false);
              var data = null;
              var err = null;
              if (type === "buffer") {
                req.responseType = "arraybuffer";
              } else {
                req.overrideMimeType("text/plain; charset=x-user-defined");
              }`;

const at = src.indexOf(search);
if (at < 0) {
	console.error('\nERROR: patch-fs: syncDownloadFileModern anchor not found');
	process.exit(1);
}
src = src.slice(0, at) + replacement + src.slice(at + search.length);

const bodyOld = `                      case "buffer":
                        var text = req.responseText;
                        data = new Buffer3(text.length);
                        for (var i = 0; i < text.length; i++) {
                          data.writeUInt8(text.charCodeAt(i), i);
                        }
                        return;`;

const bodyNew = `                      case "buffer":
                        var u8 = new Uint8Array(req.response);
                        data = new Buffer3(u8.length);
                        for (var i = 0; i < u8.length; i++) {
                          data.writeUInt8(u8[i] & 0xff, i);
                        }
                        return;`;

if (src.indexOf(bodyOld) < 0) {
	console.error('\nERROR: patch-fs: buffer branch anchor not found');
	process.exit(1);
}
src = src.split(bodyOld).join(bodyNew);

fs.writeFileSync(file, src);
console.log('  patched browserfs XHR reader');
