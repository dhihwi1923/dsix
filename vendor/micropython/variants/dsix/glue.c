// DSIX libc shims for wasm (see below).  Deliberately free of
// MicroPython headers: the qstr extraction pass compiles this file with a
// config that would trip an #error in misc.h.
// ---------------------------------------------------------------- DSIX
// wasi-libc has no notion of a current directory: getcwd() answers "/",
// chdir() fails, and every relative path therefore resolves against the
// preopen.  The kernel does have a real cwd, so these three functions ask
// it.  Fixing getcwd() is what makes relative paths work everywhere --
// wasi-libc's own path resolution calls it to turn "x.py" into an
// absolute path before matching it against the preopens.
#if defined(__wasi__)
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>

__attribute__((import_module("env"), import_name("dsix_getcwd")))
int dsix_getcwd(char *buf, int size);

__attribute__((import_module("env"), import_name("dsix_chdir")))
int dsix_chdir(const char *path);

char *getcwd(char *buf, size_t size) {
    if (buf == NULL) {
        if (size == 0) {
            size = 512;
        }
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

int chdir(const char *path) {
    int r = dsix_chdir(path);
    if (r < 0) {
        errno = -r;
        return -1;
    }
    return 0;
}

char *realpath(const char *path, char *resolved) {
    char tmp[1024];
    const char *out = path;
    if (path[0] != '/') {
        if (getcwd(tmp, sizeof(tmp)) == NULL) {
            return NULL;
        }
        size_t n = strlen(tmp);
        if (n + 1 + strlen(path) + 1 > sizeof(tmp)) {
            errno = ENAMETOOLONG;
            return NULL;
        }
        tmp[n] = '/';
        strcpy(tmp + n + 1, path);
        out = tmp;
    }
    size_t len = strlen(out) + 1;
    if (resolved == NULL) {
        resolved = malloc(len);
        if (resolved == NULL) {
            errno = ENOMEM;
            return NULL;
        }
    }
    memcpy(resolved, out, len);
    return resolved;
}
#endif
