// Shared helper for the test suites: bring a built .dpk into the system
// and install it, the same way a user does (drag it in, run dsixpm).
//
// The games are packages now, so every suite that exercises one has to
// install it first.  Keeping that here means one place to fix when the
// install UX changes.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

async function screenOf(page) {
	return page.evaluate(() => {
		const b = window.__term.buffer.active; const L = [];
		for (let i = 0; i < b.length; i++) {
			const l = b.getLine(i);
			if (l) L.push(l.translateToString(true).replace(/\s+$/, ''));
		}
		while (L.length && !L[L.length - 1].trim()) L.pop();
		return L.join('\n');
	});
}

async function waitFor(page, re, t) {
	const s = Date.now();
	while (Date.now() - s < t) {
		if (re.test(await screenOf(page))) return true;
		await page.waitForTimeout(120);
	}
	return false;
}

// drop a host file onto the terminal (it lands in the tree's last dir,
// which after login is /home/browsix)
export async function dropFile(page, hostPath, name) {
	const b64 = fs.readFileSync(hostPath).toString('base64');
	// clear the previous toast so the wait below cannot match it
	await page.evaluate(() => {
		const el = document.getElementById('tree-toast');
		if (el) el.textContent = '';
	});
	await page.evaluate(([b, n]) => {
		const bin = atob(b);
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		const dt = new DataTransfer();
		dt.items.add(new File([bytes], n, { type: 'application/octet-stream' }));
		document.getElementById('term').dispatchEvent(new DragEvent('drop', {
			dataTransfer: dt, bubbles: true, cancelable: true,
		}));
	}, [b64, name || path.basename(hostPath)]);
	// the toast is the signal that the write finished; it was cleared
	// above so this cannot match the previous upload.  It also names the
	// directory the file landed in, which is the shell's cwd.
	await waitFor(page, /已上传/, 20000);
	const toast = await page.evaluate(() => {
		const el = document.getElementById('tree-toast');
		return el ? el.textContent : '';
	});
	const m = /→\s*(\S+)/.exec(toast);
	const dir = m ? m[1] : '/home/browsix';
	return dir.replace(/\/$/, '') + '/' + (name || path.basename(hostPath));
}

// install dist/pkg/<name>_<version>.dpk (or an explicit path)
export async function installPackage(page, dpkPath) {
	let file = dpkPath;
	if (!fs.existsSync(file)) file = path.join(root, 'dist/pkg', dpkPath);
	if (!fs.existsSync(file))
		throw new Error('missing package ' + file + ' -- run npm run build first');
	const name = path.basename(file);
	const dest = await dropFile(page, file, name);
	await page.keyboard.type('dsixpm install ' + path.basename(dest), { delay: 2 });
	await page.keyboard.press('Enter');
	const ok = await waitFor(page, /installed \S+ [0-9]/, 180000);
	if (!ok) throw new Error('dsixpm install ' + name + ' did not finish:\n' + await screenOf(page));
	return name;
}

export async function fileExists(page, p) {
	return page.evaluate((q) => new Promise((r) =>
		window.kernel.fs.stat(q, (e) => r(!e))), p);
}
