#!/usr/bin/env node
// ipcalc — show network/broadcast/host range for an address with a prefix.
//
//   ipcalc ADDRESS/PREFIX
'use strict';
var arg = process.argv[2];
if (!arg) {
	process.stderr.write('usage: ipcalc ADDRESS/PREFIX\n');
	process.exit(1);
}
var m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)(?:\/(\d+))?$/.exec(arg);
if (!m) {
	process.stderr.write('ipcalc: invalid address: ' + arg + '\n');
	process.exit(1);
}
var ip = [m[1], m[2], m[3], m[4]].map(Number);
var prefix = m[5] === undefined ? 24 : parseInt(m[5], 10);
if (ip.some(function (o) { return o < 0 || o > 255; }) || prefix < 0 || prefix > 32) {
	process.stderr.write('ipcalc: invalid address or prefix\n');
	process.exit(1);
}
function toInt(a) { return ((a[0] << 24) | (a[1] << 16) | (a[2] << 8) | a[3]) >>> 0; }
function toIp(v) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.'); }
var mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
var addr = toInt(ip);
var network = (addr & mask) >>> 0;
var broadcast = (network | (~mask >>> 0)) >>> 0;
var hosts = prefix >= 31 ? 0 : (1 << (32 - prefix)) - 2;
process.stdout.write(
	'Address:   ' + arg + '\n' +
	'Netmask:   ' + toIp(mask) + ' = ' + prefix + '\n' +
	'Network:   ' + toIp(network) + '/' + prefix + '\n' +
	'Broadcast: ' + toIp(broadcast) + '\n' +
	'Hosts/Net: ' + hosts + '\n', function () { process.exit(0); });
