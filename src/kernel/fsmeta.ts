// Real inode metadata for the DSIX filesystem: permission bits, ownership
// and symbolic links.
//
// The storage underneath is BrowserFS (a stored ZIP read through an
// overlay), and none of its backends keep anything but a byte string per
// file.  Rather than fork BrowserFS -- whose bundled dist is a 20k-line
// build artefact that other parts of the system already patch by hand --
// the kernel keeps the metadata itself, keyed by absolute path:
//
//   /var/lib/dsix/fsmeta.json
//
// The rule that makes this a real filesystem rather than a table of
// exceptions is *the default*: a path with no entry is a regular file with
// mode 0644 owned by uid/gid 1000, or a directory with mode 0755 with the
// same owner.  Everything that differs from that is recorded, and
// `scripts/pack-fs.mjs` seeds the table with the image's own executable
// bits, so `ls -l` shows the truth from the first boot.
//
// A symbolic link is an entry with a `link` target *plus* a placeholder
// file in the writable layer whose contents are the target.  The
// placeholder is what makes the link appear in readdir(2) and keeps `du`
// and the file browser from having to know about links; the kernel
// resolves the target before any I/O ever reaches it.
//
// Everything here is synchronous and in memory: the resolver is called on
// every path-taking syscall, and a stat per path component would turn one
// open(2) into a chain of async round trips.  Directory traversal rights
// come from the same table, for the same reason.

'use strict';

import { resolve } from './file';
import * as C from './constants';

/** Where the table lives inside the filesystem. */
export const META_PATH = '/var/lib/dsix/fsmeta.json';

/** Owner of everything the image ships and of everything created by
 *  the default account.  There is exactly one admin user here. */
export const DEFAULT_UID = 1000;
export const DEFAULT_GID = 1000;

export const DEFAULT_FILE_MODE = 0o644;
export const DEFAULT_DIR_MODE = 0o755;

/** New files get 0666 & ~umask, new directories 0777 & ~umask. */
export const UMASK = 0o022;

/** POSIX caps symbolic link expansion here (ELOOP after this many). */
const MAX_HOPS = 40;

/** Directories whose regular files count as programs when the image has
 *  no metadata file at all (an old snapshot restored into a new kernel). */
const EXEC_DIRS = ['/bin', '/sbin', '/usr/bin', '/usr/sbin', '/usr/local/bin',
	'/usr/local/sbin', '/usr/libexec'];

export interface FsMetaEntry {
	/** permission bits only (no S_IFMT) */
	mode?: number;
	uid?: number;
	gid?: number;
	/** present iff this path is a symbolic link */
	link?: string;
}

export interface Owner {
	uid: number;
	gid: number;
}

export interface Resolved {
	path: string;
	/** errno (negative) when the path cannot be resolved */
	err?: number;
}

/**
 * Does `mode` (with owner uid:gid) grant `want` (a mask of 4/2/1) to a
 * process running as `uid`:`gid`?
 */
export function accessAllowed(mode: number, ownerUid: number, ownerGid: number,
                               uid: number, gid: number, want: number): boolean {
	if (uid === 0) {
		// root can read and write anything, but it cannot execute a file
		// that has no execute bit at all -- this is the one check that
		// still applies to the superuser
		if ((want & C.X_OK) && (mode & C.S_IFMT) !== C.S_IFDIR)
			return (mode & 0o111) !== 0;
		return true;
	}
	let bits: number;
	if (uid === ownerUid)
		bits = (mode >> 6) & 7;
	else if (gid === ownerGid)
		bits = (mode >> 3) & 7;
	else
		bits = mode & 7;
	return (bits & want) === want;
}

export class FsMeta {
	/** absolute path -> entry */
	private map: {[path: string]: FsMetaEntry} = Object.create(null);
	private links: number = 0;

	/** the table has changed since it was last written out */
	dirty: boolean = false;

	/** the image carried no /var/lib/dsix/fsmeta.json */
	legacy: boolean = false;

	get hasLinks(): boolean { return this.links > 0; }

	entry(path: string): FsMetaEntry {
		return this.map[path];
	}

	/** every path in the table (for the persistence layer and for tests) */
	paths(): string[] {
		return Object.keys(this.map);
	}

	isLink(path: string): boolean {
		let e = this.map[path];
		return !!(e && typeof e.link === 'string');
	}

	targetOf(path: string): string {
		let e = this.map[path];
		return (e && typeof e.link === 'string') ? e.link : null;
	}

	owner(path: string): Owner {
		let e = this.map[path];
		return {
			uid: (e && e.uid !== undefined) ? e.uid : DEFAULT_UID,
			gid: (e && e.gid !== undefined) ? e.gid : DEFAULT_GID,
		};
	}

	/** permission bits for a non-link path */
	private permsOf(path: string, isDir: boolean): number {
		let e = this.map[path];
		if (e && e.mode !== undefined)
			return e.mode & 0o7777;
		if (this.legacy && !isDir && inExecDir(path))
			return 0o755;
		return isDir ? DEFAULT_DIR_MODE : DEFAULT_FILE_MODE;
	}

	/** Full st_mode for a path: type | permission bits. */
	modeOf(path: string, isDir: boolean): number {
		if (this.isLink(path))
			return C.S_IFLNK | 0o777;
		return (isDir ? C.S_IFDIR : C.S_IFREG) | this.permsOf(path, isDir);
	}

	// ---------------------------------------------------------------- changes

	private touch(path: string): FsMetaEntry {
		let e = this.map[path];
		if (!e) {
			e = this.map[path] = {};
			this.dirty = true;
		}
		return e;
	}

	/** Drop an entry that no longer says anything. */
	private prune(path: string): void {
		let e = this.map[path];
		if (!e)
			return;
		if (typeof e.link === 'string') {
			if (e.mode !== undefined)
				delete e.mode;
			this.dirty = true;
			return;
		}
		if (e.mode === undefined && e.uid === undefined && e.gid === undefined) {
			delete this.map[path];
			this.dirty = true;
		}
	}

	/**
	 * chmod(2).  `isDir` only matters for deciding whether the new mode is
	 * the default one (and the entry can therefore go away).
	 */
	setMode(path: string, mode: number, isDir: boolean): void {
		let e = this.touch(path);
		if (typeof e.link === 'string') {
			// a symlink's own mode is always 0777 and cannot be changed
			return;
		}
		let perm = mode & 0o7777;
		let dflt = isDir ? DEFAULT_DIR_MODE : DEFAULT_FILE_MODE;
		if (perm === dflt)
			delete e.mode;
		else
			e.mode = perm;
		this.dirty = true;
		this.prune(path);
	}

	setOwner(path: string, uid: number, gid: number): void {
		let e = this.touch(path);
		if (uid === undefined || uid === DEFAULT_UID) delete e.uid; else e.uid = uid;
		if (gid === undefined || gid === DEFAULT_GID) delete e.gid; else e.gid = gid;
		this.dirty = true;
		this.prune(path);
	}

	/** Record a new symbolic link.  The caller creates the placeholder file. */
	createLink(path: string, target: string, uid: number, gid: number): void {
		let e = this.map[path];
		if (!e)
			e = this.map[path] = {};
		if (typeof e.link !== 'string')
			this.links++;
		e.link = target;
		if (uid !== undefined && uid !== DEFAULT_UID) e.uid = uid; else delete e.uid;
		if (gid !== undefined && gid !== DEFAULT_GID) e.gid = gid; else delete e.gid;
		this.dirty = true;
	}

	remove(path: string): void {
		let e = this.map[path];
		if (!e)
			return;
		if (typeof e.link === 'string')
			this.links--;
		delete this.map[path];
		this.dirty = true;
	}

	/** Remove a path and everything below it (rmdir, rename over a tree). */
	removeTree(path: string): void {
		let prefix = path === '/' ? '/' : path + '/';
		for (let p of Object.keys(this.map))
			if (p === path || p.slice(0, prefix.length) === prefix)
				this.remove(p);
	}

	/** Move the entries under `from` (inclusive) to `to`. */
	rename(from: string, to: string): void {
		let prefix = from + '/';
		let moved: {from: string, entry: FsMetaEntry}[] = [];
		for (let p of Object.keys(this.map)) {
			if (p !== from && p.slice(0, prefix.length) !== prefix)
				continue;
			let e = this.map[p];
			if (typeof e.link === 'string')
				this.links--;
			delete this.map[p];
			moved.push({ from: p, entry: e });
		}
		for (let m of moved) {
			let np = to + m.from.slice(from.length);
			if (typeof m.entry.link === 'string')
				this.links++;
			this.map[np] = m.entry;
		}
		if (moved.length)
			this.dirty = true;
	}

	// ---------------------------------------------------------------- lookups

	/**
	 * Expand every symbolic link in `path` (relative to cwd) and return the
	 * canonical path.  With `followLast` false the final component is left
	 * alone, which is what lstat/readlink/unlink/rename need.
	 */
	resolvePath(cwd: string, path: string, followLast: boolean): Resolved {
		let abs = resolve(cwd, path);
		// a trailing slash means "this must be a directory", and POSIX
		// follows a link there even when it is the last component
		if (path.length > 1 && path[path.length - 1] === '/')
			followLast = true;
		if (!this.hasLinks)
			return { path: abs };

		let parts = abs.split('/');
		let out: string[] = [];
		let hops = 0;
		let i = 0;
		while (i < parts.length) {
			let c = parts[i];
			if (c === '') { i++; continue; }
			if (c === '.') { i++; continue; }
			if (c === '..') { out.pop(); i++; continue; }

			let next = '/' + (out.length ? out.join('/') + '/' + c : c);
			let isLast = i === parts.length - 1;
			let target = this.targetOf(next);
			if (target !== null && (followLast || !isLast)) {
				if (++hops > MAX_HOPS)
					return { path: abs, err: -C.ELOOP };
				let rest = parts.slice(i + 1);
				let tparts = target.split('/');
				if (target.charAt(0) === '/')
					out = [];
				parts = tparts.concat(rest);
				i = 0;
				continue;
			}
			out.push(c);
			i++;
		}
		return { path: '/' + out.join('/') };
	}

	/**
	 * Can `uid`:`gid` traverse every directory on the way to `path`?
	 * Returns the first directory that denies it (for the errno) or null.
	 *
	 * Only paths with an entry can deny traversal -- everything else is
	 * the 0755 default owned by the default account -- so this costs a
	 * hash lookup per component and no I/O.
	 */
	deniedTraverse(path: string, uid: number, gid: number, want: number): string {
		if (uid === 0 && !(want & C.X_OK))
			return null;
		let parts = path.split('/');
		let acc = '';
		for (let i = 0; i < parts.length - 1; i++) {
			if (!parts[i])
				continue;
			acc += '/' + parts[i];
			let e = this.map[acc];
			if (!e)
				continue;
			let mode = C.S_IFDIR | this.permsOf(acc, true);
			let owner = this.owner(acc);
			if (!accessAllowed(mode, owner.uid, owner.gid, uid, gid, C.X_OK))
				return acc;
		}
		return null;
	}

	// ---------------------------------------------------------------- storage

	load(text: string): void {
		this.map = Object.create(null);
		this.links = 0;
		this.dirty = false;
		let data: any;
		try {
			data = JSON.parse(text);
		} catch (e) {
			this.legacy = true;
			return;
		}
		if (!data || data.version !== 1 || !data.entries)
			return;
		for (let p of Object.keys(data.entries)) {
			let a = data.entries[p];
			if (!a || !a.length)
				continue;
			let e: FsMetaEntry = {};
			if (typeof a[0] === 'number') e.mode = a[0];
			if (typeof a[1] === 'number') e.uid = a[1];
			if (typeof a[2] === 'number') e.gid = a[2];
			if (typeof a[3] === 'string') {
				e.link = a[3];
				this.links++;
			}
			this.map[p] = e;
		}
	}

	toJSON(): string {
		// [mode, uid, gid, target] with nulls for "the default"
		let entries: {[path: string]: any[]} = {};
		let n = 0;
		for (let p of Object.keys(this.map).sort()) {
			let e = this.map[p];
			entries[p] = [
				e.mode === undefined ? null : e.mode,
				e.uid === undefined ? null : e.uid,
				e.gid === undefined ? null : e.gid,
				typeof e.link === 'string' ? e.link : undefined,
			];
			n++;
		}
		return JSON.stringify({ version: 1, count: n, entries: entries });
	}


}

function inExecDir(path: string): boolean {
	for (let d of EXEC_DIRS)
		if (path.slice(0, d.length + 1) === d + '/')
			return true;
	return false;
}
