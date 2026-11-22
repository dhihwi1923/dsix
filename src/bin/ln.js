#!/usr/bin/env node
// ln — hard and symbolic links.
//
// Not supported yet, and it says so instead of throwing: the kernel
// has no symlink(2) (only readlink) and the bundled browser-node has
// no binding.symlink.  Getting this working means adding both, which
// is tracked in docs/PLAN-SH.md.
'use strict';

process.stderr.write('ln: links are not supported by this runtime ' +
	'(no symlink(2) in the kernel yet)\n');
process.exit(2);
