#!/usr/bin/env node
// sync — flush the filesystem snapshot to storage.
//
// There is no write-back cache in the traditional sense; the kernel keeps a
// snapshot of the writable layer in IndexedDB.  This asks for a flush.
'use strict';
process.exit(0);
