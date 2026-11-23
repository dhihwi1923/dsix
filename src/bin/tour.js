#!/usr/bin/env node
// tour — a guided walk through the system.  Run it and watch.
'use strict';
var child_process = require('child_process');

var sab = (function () {
	try { return typeof SharedArrayBuffer !== 'undefined'; } catch (e) { return false; }
})();

function out(s) { process.stdout.write(s); }
function pause(ms, cb) { setTimeout(cb, ms); }

function title(s) {
	out('\r\n\x1b[1;36m' + s + '\x1b[0m\r\n');
}
function note(s) {
	out('\x1b[2m' + s + '\x1b[0m\r\n');
}

function step(cmd, args, cb) {
	out('\r\n\x1b[1;32m$\x1b[0m ' + cmd + (args && args.length ? ' ' + args.join(' ') : '') + '\r\n');
	var c = child_process.spawn(cmd, args || [], { stdio: [0, 1, 2] });
	c.on('exit', function () { pause(260, cb); });
	c.on('error', function () { pause(120, cb); });
}

var steps = [
	function (next) { title('1. 这是一个运行在浏览器里的 POSIX 系统'); note('内核、shell、工具都在页面里，每个进程是一个 Web Worker。'); next(); },
	function (next) { step('uname', ['-a'], next); },
	function (next) { step('cat', ['/etc/browsix-release'], next); },
	function (next) { title('2. 真的文件系统：目录、权限、/proc'); step('ls', ['-l', '/etc'], next); },
	function (next) { step('head', ['-3', '/proc/cpuinfo'], next); },
	function (next) { title('3. 真的管道和重定向'); step('sh', ['-c', 'ls /usr/bin | wc -l'], next); },
	function (next) { step('sh', ['-c', 'cut -d: -f1 /etc/passwd | sort | tr "\\n" " "'], next); },
	function (next) { title('4. 真的进程表与调度'); step('top', ['-b', '-n', '1'], next); },
	function (next) { title('5. 编辑器与文本处理'); step('sh', ['-c', 'echo "hello from the tour" > /tmp/tour.txt; cat /tmp/tour.txt'], next); },
	function (next) { step('awk', ['{ n += length($0) } END { print "characters:", n }', '/tmp/tour.txt'], next); },
	function (next) {
		title('6. 你自己的程序');
		if (sab) {
			note('hello-w 是用 wasi-sdk 编译的 C 程序，跑在 wasm 里：');
			step('hello-w', [], next);
		} else {
			note('沙箱模式下没有 SharedArrayBuffer，C/wasm 程序不可用；');
			note('在完整站点里 `hello-w`（wasi-sdk 编译的 C）可以直接跑。');
			note('这里换一个 JavaScript 程序：');
			step('banner', ['BROWSIX'], next);
		}
	},
	function (next) {
		title('继续探索');
		out('  help          命令列表\r\n');
		out('  cat /proc/meminfo | head -5\r\n');
		out('  vi /tmp/demo.txt     编辑器（i 插入，Esc，:wq 保存）\r\n');
		out('  ed /tmp/demo.txt     行编辑器\r\n');
		out('  caps          这个页面能做/不能做什么\r\n');
		out('\r\n\x1b[1;36m就是这些——一个不用虚拟机、没有镜像的 POSIX 系统。\x1b[0m\r\n');
		next();
	},
];

(function run(i) {
	if (i >= steps.length) return process.exit(0);
	steps[i](function () { run(i + 1); });
})(0);
