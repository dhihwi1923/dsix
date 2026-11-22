#!/usr/bin/env node
// tty — print the name of the terminal connected to stdin.
'use strict';
var fs = require('fs');

fs.fstat(0, function (err, st) {
	if (err || !st || !st.isCharacterDevice || !st.isCharacterDevice()) {
		process.stderr.write('not a tty\n', function () { process.exit(1); });
		return;
	}
	process.stdout.write('/dev/tty\n', function () { process.exit(0); });
});
