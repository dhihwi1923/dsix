#!/usr/bin/env node
'use strict';
var env = process.env || {};
var keys = Object.keys(env).sort();
keys.forEach(function (k) { process.stdout.write(k + '=' + env[k] + '\n'); });
process.exit(0);
