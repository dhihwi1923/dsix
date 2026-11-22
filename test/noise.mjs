// BrowserFS 0.5 throws inside its synchronous XHR layer whenever a stat
// or read probes a path that does not exist in the read-only tree: the
// 404 handler writes -1 into a byte buffer ("value is out of bounds").
// The call that triggered it has already failed and its caller handles
// the error, so this is pure noise -- but the browser reports it as an
// uncaught exception, which otherwise fails every suite.
export function isKnownNoise(message) {
	return /value is out of bounds/.test(message || '');
}

/** page.on('pageerror', recordErrors(list)) */
export function recordErrors(list) {
	return (e) => { if (!isKnownNoise(e.message)) list.push(e.message); };
}
