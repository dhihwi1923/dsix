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
const SKIP = { '/proc': 1, '/dev': 1, '/usr': 1, '/bin': 1, '/boot': 1 };

function walkSync(fs: any, path: string, out: PersistEntry[]): void {
	if (SKIP[path])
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
			if (!SKIP[p]) {
				out.push({ path: p, dir: true });
				walkSync(fs, p, out);
			}
			continue;
		}
		try {
			const data = fs.readFileSync(p);
			// BrowserFS buffers are DataView-backed: indexing them yields
			// undefined, so go through readUInt8
			const n = data.length || 0;
			const u8 = new Uint8Array(n);
			for (let k = 0; k < n; k++)
				u8[k] = (typeof data.readUInt8 === 'function' ? data.readUInt8(k) : data[k]) & 0xff;
			out.push({ path: p, dir: false, data: u8 });
		} catch (e) {
			/* unreadable: skip it rather than losing the rest */
		}
	}
}

export function saveTree(fs: any, cb: (err?: any) => void): void {
	if (!fs) {
		cb('no writable layer');
		return;
	}
	const entries: PersistEntry[] = [];
	walkSync(fs, '/', entries);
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
			const entries: PersistEntry[] = (req.result || []).sort(
				(a, b) => depth(a.path) - depth(b.path));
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
			cb();
		};
		tx.onerror = () => {
			db.close();
			cb(tx.error);
		};
	});
}
