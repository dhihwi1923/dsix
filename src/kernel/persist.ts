// Persistence for the writable layer.
//
// The root filesystem is a read-only XHR tree with an in-memory overlay on
// top; without this, everything written is gone on reload.  BrowserFS does
// ship an IndexedDB filesystem, but mounting it under OverlayFS failed in
// this fork (`_this.init is not a function`), so instead we snapshot the
// *writable layer* into IndexedDB and replay it at boot.
//
// What is stored is only what the overlay holds, never the 7 MB of
// read-only system files.

'use strict';

const DB_NAME = 'browsix-fs';
const DB_VERSION = 1;
const STORE = 'entries';

export interface PersistEntry {
	path: string;
	dir: boolean;
	data?: Uint8Array;
}

function openDb(cb: (err: any, db?: IDBDatabase) => void): void {
	if (typeof indexedDB === 'undefined') {
		cb('no indexedDB');
		return;
	}
	let req: IDBOpenDBRequest;
	try {
		req = indexedDB.open(DB_NAME, DB_VERSION);
	} catch (e) {
		cb(e);
		return;
	}
	req.onupgradeneeded = () => {
		const db = req.result;
		if (!db.objectStoreNames.contains(STORE))
			db.createObjectStore(STORE, { keyPath: 'path' });
	};
	req.onsuccess = () => cb(null, req.result);
	req.onerror = () => cb(req.error || 'indexedDB open failed');
}

function depth(p: string): number {
	let n = 0;
	for (let i = 0; i < p.length; i++)
		if (p[i] === '/') n++;
	return n;
}

/* The writable layer is a SyncKeyValueFileSystem: its async wrappers are
 * not usable (they throw "cb is not a function"), so walk it synchronously.
 * It is an in-memory hash map, so this is cheap. */
// The merged view includes the read-only system tree (7 MB of sh/node/wasm
// tools); only user-writable areas are worth persisting.
const SKIP = { '/proc': 1, '/dev': 1, '/bin': 1, '/boot': 1 };

/** /usr is the read-only system tree, but /usr/local belongs to the user. */
function skipPath(path: string): boolean {
	if (SKIP[path])
		return true;
	if (path === '/usr')
		return false;                       // must descend to find local
	if (path.indexOf('/usr/') === 0 &&
	    path !== '/usr/local' && path.indexOf('/usr/local/') !== 0)
		return true;
	return false;
}

function walkSync(fs: any, path: string, out: PersistEntry[]): void {
	if (skipPath(path))
		return;
	let names: string[] = [];
	try {
		names = fs.readdirSync(path);
	} catch (e) {
		return;
	}
	for (let i = 0; i < names.length; i++) {
		const name = names[i];
		const p = path === '/' ? '/' + name : path + '/' + name;
		let st: any;
		try {
			st = fs.statSync(p);
		} catch (e) {
			continue;
		}
		if (st.isDirectory()) {
			if (!skipPath(p)) {
				out.push({ path: p, dir: true });
				walkSync(fs, p, out);
			}
			continue;
		}
		try {
			const data = fs.readFileSync(p);
			// BrowserFS buffers are DataView-backed: indexing them yields
			// undefined, so a naive copy has to go through readUInt8.  That
			// is one call per byte, and a 2 MB package made every snapshot
			// take long enough to lose a quick reload; view the same bytes
			// directly when the buffer exposes its underlying ArrayBuffer.
			const n = data.length || 0;
			let u8 = null;
			if (data.buffer && typeof data.byteOffset === 'number') {
				try {
					u8 = new Uint8Array(data.buffer, data.byteOffset, n).slice();
				} catch (e2) {
					u8 = null;
				}
			}
			if (!u8) {
				u8 = new Uint8Array(n);
				for (let k = 0; k < n; k++)
					u8[k] = (typeof data.readUInt8 === 'function' ? data.readUInt8(k) : data[k]) & 0xff;
			}
			out.push({ path: p, dir: false, data: u8 });
		} catch (e) {
			/* unreadable: skip it rather than losing the rest */
		}
	}
}

export function collect(fs: any): PersistEntry[] {
	const entries: PersistEntry[] = [];
	if (fs)
		walkSync(fs, '/', entries);
	return entries;
}

// ---- synchronous mirror -------------------------------------------
// IndexedDB writes are async, so a reload that happens right after a
// write can beat them.  localStorage is synchronous and survives an
// immediate reload; it is small (~5 MB) so only used for small trees.
const LOCAL_KEY = 'browsix-fs-lite';
const LOCAL_LIMIT = 2 * 1024 * 1024;
const LOCAL_TS_KEY = 'browsix-fs-idb-at';
let localSavedAt = 0;

function toBase64(u8: Uint8Array): string {
	let s = '';
	for (let i = 0; i < u8.length; i++)
		s += String.fromCharCode(u8[i]);
	return btoa(s);
}

function fromBase64(s: string): Uint8Array {
	const bin = atob(s);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++)
		out[i] = bin.charCodeAt(i);
	return out;
}

export function saveLocal(entries: PersistEntry[]): boolean {
	try {
		// Measure before encoding.  Once a package is installed the tree
		// holds megabytes, and base64-ing all of it only to drop the result
		// costs seconds *per flush* -- which delays the IndexedDB write that
		// actually matters and makes a quick reload look like data loss.
		let total = 0;
		for (const e of entries)
			total += e.dir ? e.path.length + 16
				: e.path.length + ((e.data ? e.data.length : 0) * 4 / 3) + 32;
		if (total > LOCAL_LIMIT)
			return false;
		const savedAt = Date.now();
		const plain = entries.map((e) => {
			if (e.dir) {
				total += e.path.length + 16;
				return { p: e.path, d: 1 };
			}
			total += e.path.length + (e.data ? e.data.length * 4 / 3 : 0) + 32;
			return { p: e.path, b: toBase64(e.data || new Uint8Array(0)) };
		});
		if (total > LOCAL_LIMIT)
			return false;
		localStorage.setItem(LOCAL_KEY, JSON.stringify({ t: savedAt, e: plain }));
		return true;
	} catch (e) {
		return false;
	}
}

function loadLocal(): PersistEntry[] | null {
	try {
		const raw = localStorage.getItem(LOCAL_KEY);
		if (!raw)
			return null;
		const doc = JSON.parse(raw);
		const plain = Array.isArray(doc) ? doc : doc && doc.e;
		if (!Array.isArray(plain))
			return null;
		if (doc && typeof doc.t === 'number')
			localSavedAt = doc.t;
		return plain.map((e: any) => e.d
			? { path: e.p, dir: true }
			: { path: e.p, dir: false, data: fromBase64(e.b || '') });
	} catch (e) {
		return null;
	}
}

export function saveTree(fs: any, cb: (err?: any) => void): void {
	if (!fs) {
		cb('no writable layer');
		return;
	}
	const entries = collect(fs);
	saveLocal(entries);
	openDb((e, db) => {
		if (e || !db) {
			cb(e);
			return;
		}
		let tx: IDBTransaction;
		try {
			tx = db.transaction(STORE, 'readwrite');
		} catch (e2) {
			cb(e2);
			return;
		}
		const store = tx.objectStore(STORE);
		store.clear();
		for (const ent of entries)
			store.put(ent);
		tx.oncomplete = () => {
			db.close();
			try { localStorage.setItem(LOCAL_TS_KEY, String(Date.now())); } catch (e) {}
			cb();
		};
		tx.onerror = () => {
			db.close();
			cb(tx.error || 'transaction failed');
		};
		tx.onabort = () => {
			db.close();
			cb(tx.error || 'transaction aborted');
		};
	});
}

/** Replay the saved tree into a (fresh) writable layer. */
export function loadTree(fs: any, cb: (err?: any, applied?: number) => void): void {
	if (!fs) {
		cb('no writable layer');
		return;
	}
	openDb((e, db) => {
		if (e || !db) {
			cb(e);
			return;
		}
		let tx: IDBTransaction;
		try {
			tx = db.transaction(STORE, 'readonly');
		} catch (e2) {
			cb(e2);
			return;
		}
		const req = tx.objectStore(STORE).getAll();
		req.onsuccess = () => {
			let entries: PersistEntry[] = (req.result || []).sort(
				(a, b) => depth(a.path) - depth(b.path));
			// the synchronous mirror may be newer (a reload can beat the
			// async write), so pick whichever snapshot was written last
			const local = loadLocal();
			const idbAt = Number(localStorage.getItem(LOCAL_TS_KEY) || 0);
			if (local && (localSavedAt > idbAt || !entries.length))
				entries = local.sort((a, b) => depth(a.path) - depth(b.path));
			db.close();
			let applied = 0;
			for (const ent of entries) {
				try {
					if (ent.dir) {
						fs.mkdirSync(ent.path, 0o755);
					} else {
						// same story in reverse: build the buffer byte by byte
						const B = (globalThis as any).Buffer;
						const data = ent.data || new Uint8Array(0);
						const buf = new B(data.length);
						for (let k = 0; k < data.length; k++)
							buf.writeUInt8(data[k] & 0xff, k);
						fs.writeFileSync(ent.path, buf);
					}
					applied++;
				} catch (e2) {
					if (applied < 3)
						console.warn('[persist] restore ' + ent.path + ' failed:', e2);
				}
			}
			cb(null, applied);
		};
		req.onerror = () => {
			db.close();
			cb(req.error || 'read failed');
		};
	});
}

export function clearTree(cb: (err?: any) => void): void {
	openDb((e, db) => {
		if (e || !db) {
			cb(e);
			return;
		}
		const tx = db.transaction(STORE, 'readwrite');
		tx.objectStore(STORE).clear();
		tx.oncomplete = () => {
			db.close();
			try { localStorage.setItem(LOCAL_TS_KEY, String(Date.now())); } catch (e) {}
			cb();
		};
		tx.onerror = () => {
			db.close();
			cb(tx.error);
		};
	});
}
