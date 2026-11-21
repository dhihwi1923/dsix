#!/usr/bin/env node
'use strict';
var u = process.env.USER || 'browsix';
process.stdout.write('uid=1000(' + u + ') gid=1000(' + u + ') groups=1000(' + u + ')\n');
process.exit(0);
