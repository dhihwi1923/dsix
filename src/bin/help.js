#!/usr/bin/env node
// help — what this system can do.
'use strict';
var out = process.stdout;

var SECTIONS = [
	['shell builtins', [
		['cd DIR', 'change directory'],
		['pwd', 'print working directory'],
		['exit [N]', 'leave the shell'],
		['export V=1', 'set an environment variable'],
	]],
	['view / edit', [
		['nano FILE', 'GNU nano: ^O save, ^X exit, ^W search, ^G help'],
		['vi FILE', 'modal editor: i insert, Esc normal, :wq save, :q quit'],
		['ed [-p PS] FILE', 'line editor: a append, . end, 1,$p print, w write, q quit'],
		['less / more FILE', 'real GNU less 668: space/b, g/G, /search, n/N, -N'],
		['cat head tail tac rev', 'dump and reverse text'],
		['nl fold expand unexpand', 'line numbers, wrapping, tab conversion'],
	]],
	['search / compare', [
		['grep -ivnclq PAT', 'regex search'],
		['sed -n / s///', 'stream editor'],
		['awk PROGRAM', 'pattern/action: $1..$NF, NR, arrays, BEGIN/END, printf'],
		['find PATH -name/-type', 'walk a tree'],
		['diff / cmp / comm', 'compare files'],
		['sort -rnu uniq -cdu cut -d/-c', 'text pipelines'],
		['tr paste split shuf', 'transform and shuffle'],
	]],
	['files', [
		['ls -la stat du df', 'list and inspect'],
		['cp mv rm mkdir rmdir ln', 'the usual'],
		['touch truncate dd install', 'create, resize, copy'],
		['readlink realpath basename dirname', 'paths'],
		['mktemp split split -l N', 'temporaries and splitting'],
		
	]],
	['encoding / digests', [
		['base64 base32', 'encode; -d to decode'],
		['uuencode uudecode', 'traditional uuencode'],
		['md5sum sha1sum sha256sum', 'checksums'],
		['cksum', 'POSIX CRC-32 (not zlib)'],
		['od hexdump xxd strings ascii', 'binary inspection'],
		['dos2unix unix2dos', 'CRLF conversion'],
	]],
	['processes', [
		['ps top pstree', 'process table, live view, tree'],
		['kill -SIG PID', 'signal a process'],
		['pkill / killall PAT', 'signal by name'],
		['pidof pgrep -l', 'find pids'],
		['jobs fg bg ^Z', 'job control'],
		['nice renice time timeout watch', 'scheduling and repetition'],
		['sleep usleep yes', 'waiting'],
	]],
	['system', [
		['uname hostname uptime free nproc', 'system information'],
		['id whoami groups logname', 'identity'],
		['su [-c CMD] [USER]', 'switch user (root needs a password)'],
		['passwd [USER]', 'change a password'],
		['env printenv export', 'environment'],
		['stty tty reset clear', 'terminal control'],
		['date cal banner', 'dates and decoration'],
		['seq expr printf factor ipcalc', 'numbers'],
		['which wget curl', 'lookup and download'],
		['tour', 'guided walk through the system'],
		['caps', 'what this page can and cannot do'],
		['fork-demo', 'fork() emulation demo (needs BROWSIX_FORK=1)'],
	]],
	['backup', [
		['dsixbackup [FILE.zip]', 'snapshot /home /etc /var /usr/local into a zip'],
		['dsixbackup list FILE.zip', 'what is in a snapshot'],
		['dsixbackup restore FILE.zip', 'put it back (--dry-run to preview)'],
		['file tree ⭳', 'download the selected file to the host (backups leave this way)'],
	]],
	['packages', [
		['dsixpm install FILE.dpk', 'install a .dpk: plain ustar, unpacks into /usr/local'],
		['dsixpm list / files / info', 'what is installed, what it owns, what it needs'],
		['dsixpm remove NAME', 'uninstall (refuses to break a dependency)'],
		['dsixpm verify / owner PATH', 're-check files, or find who owns one'],
		['dsixpm build DIR -o X.dpk', 'build a package from a tree with DSIX-PKG.json'],
	]],
	['games', [
		['(not installed by default)', 'dsixpm install bsdgames_2.17.dpk / 2048 / cmatrix'],
		['tetris [-l N]', 'Tetris (bsd-games): j/k/l, space drops, q quits'],
		['2048 [SCHEME]', '2048: arrows or wasd, q then y to quit'],
		['cmatrix [-abrv]', 'the matrix rain: q or ^C to quit'],
		['primes [START [STOP]]', 'bsd-games: the primes in a range'],
		['caesar N, morse, pig', 'ROT-N, Morse code, pig latin (all read stdin)'],
		['pom', 'moon phase for now'],
		['rain, snake, gomoku', 'curses: rain, snake (x quits), gomoku (h8 to move)'],
		['wargames', 'the 1983 film, as a shell script'],
	]],
	['programming', [
		['python / mpy [FILE]', 'MicroPython 1.26 (wasm): -c CMD, script, or REPL'],
		['micropython-w -c CMD', 'the same interpreter, explicit binary name'],
		['gcc / cc / cc-js', 'on the host only: compile C into the image'],
	]],
	['keyboard', [
		['Tab', 'complete commands and paths'],
		['Up / Down', 'history (persisted)'],
		['Ctrl-R', 'reverse search'],
		['Ctrl-C', 'interrupt the foreground job'],
		['Ctrl-Z', 'suspend it, then: jobs / fg / bg'],
		['Ctrl-D', 'end of input / leave the shell'],
	]],
];

function pad(s, n) { while (s.length < n) s += ' '; return s; }

var text = '\n  DSIX 1.1 (Armor) — a POSIX-like system running inside your browser.\n\n' +
	'  Every command is a real process in its own Web Worker; pipes and\n' +
	'  redirections go through the kernel.  Type a command with no arguments\n' +
	'  for its usage.  The full list lives in docs/TOOLS.md in the repository.\n\n';

SECTIONS.forEach(function (sec) {
	text += '  ' + sec[0] + '\n';
	sec[1].forEach(function (row) {
		text += '    ' + pad(row[0], 34) + row[1] + '\n';
	});
	text += '\n';
});

out.write(text, function () { process.exit(0); });
