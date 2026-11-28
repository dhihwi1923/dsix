/* cwd and path resolution for DSIX wasm programs.
 *
 * wasi-libc has no notion of a current directory: getcwd() answers "/",
 * chdir() fails, and every relative path therefore resolves against the
 * preopen.  The kernel does have a real cwd, so these ask it (traps 183
 * and 12).  Fixing getcwd() is what makes relative paths work
 * everywhere -- wasi-libc resolves "x.py" to an absolute path before
 * matching it against the preopens.
 *
 * realpath() cannot resolve symlinks (the VFS has none worth resolving
 * here), but it does have to produce an absolute, normalised path: nano
 * calls it on "." at startup and refuses to open any file if it fails.
 */
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

__attribute__((import_module("env"), import_name("dsix_getcwd")))
int dsix_getcwd(char *buf, int size);

__attribute__((import_module("env"), import_name("dsix_chdir")))
int dsix_chdir(const char *path);

char *getcwd(char *buf, size_t size)
{
	if (buf == NULL) {
		if (size == 0)
			size = 512;
		buf = malloc(size);
		if (buf == NULL) {
			errno = ENOMEM;
			return NULL;
		}
	}
	int r = dsix_getcwd(buf, (int)size);
	if (r < 0) {
		errno = -r;
		return NULL;
	}
	return buf;
}

int chdir(const char *path)
{
	int r = dsix_chdir(path);
	if (r < 0) {
		errno = -r;
		return -1;
	}
	return 0;
}

/* Collapse "//", "/./" and "x/../" in place. */
static void normalize(char *path)
{
	char *out = path;
	char *in = path;
	int at_start = 1;

	while (*in) {
		if (*in == '/') {
			if (out == path || out[-1] != '/')
				*out++ = '/';
			in++;
			continue;
		}
		if (in[0] == '.' && (in[1] == '/' || in[1] == '\0')) {
			in += 1;
			continue;
		}
		if (in[0] == '.' && in[1] == '.' &&
		    (in[2] == '/' || in[2] == '\0')) {
			if (out > path + 1) {
				out--;                 /* trailing slash */
				while (out > path && out[-1] != '/')
					out--;
			}
			in += 2;
			continue;
		}
		while (*in && *in != '/')
			*out++ = *in++;
	}
	if (out == path)
		*out++ = '/';
	/* a trailing slash is not part of a real path ("/tmp/" -> "/tmp") */
	if (out > path + 1 && out[-1] == '/')
		out--;
	*out = '\0';
	(void)at_start;
}

char *realpath(const char *path, char *resolved)
{
	char tmp[1024];
	const char *full = path;

	if (path == NULL) {
		errno = EINVAL;
		return NULL;
	}
	if (path[0] != '/') {
		if (getcwd(tmp, sizeof tmp) == NULL)
			return NULL;
		size_t n = strlen(tmp);
		if (n + 1 + strlen(path) + 1 > sizeof tmp) {
			errno = ENAMETOOLONG;
			return NULL;
		}
		if (n && tmp[n - 1] == '/')
			n--;
		tmp[n] = '/';
		strcpy(tmp + n + 1, path);
		full = tmp;
	}

	size_t len = strlen(full) + 1;
	if (resolved == NULL) {
		resolved = malloc(len);
		if (resolved == NULL) {
			errno = ENOMEM;
			return NULL;
		}
	}
	memcpy(resolved, full, len);
	normalize(resolved);
	return resolved;
}
