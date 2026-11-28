/* BSD odds and ends wasi-libc does not have.
 *
 * err(3)/warn(3) with the classic "progname: message[: strerror]" layout,
 * the getprogname(3)/setprogname(3) pair they print, and the set*id calls
 * that BSD programs make to drop privileges (DSIX has neither users nor
 * privileges: everything is root inside a browser-owned filesystem, so
 * they succeed without doing anything).
 */
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <err.h>

static const char *progname = "dsix";

void setprogname(const char *name) {
	const char *slash = strrchr(name ? name : "", '/');
	progname = slash ? slash + 1 : (name ? name : "dsix");
}

const char *getprogname(void) {
	return progname;
}

void vwarnx(const char *fmt, va_list args) {
	fprintf(stderr, "%s: ", progname);
	if (fmt)
		vfprintf(stderr, fmt, args);
	fputc('\n', stderr);
}

void warnx(const char *fmt, ...) {
	va_list args;
	va_start(args, fmt);
	vwarnx(fmt, args);
	va_end(args);
}

void vwarn(const char *fmt, va_list args) {
	int e = errno;
	fprintf(stderr, "%s: ", progname);
	if (fmt) {
		vfprintf(stderr, fmt, args);
		fputs(": ", stderr);
	}
	fprintf(stderr, "%s\n", strerror(e));
}

void warn(const char *fmt, ...) {
	va_list args;
	va_start(args, fmt);
	vwarn(fmt, args);
	va_end(args);
}

void verrx(int eval, const char *fmt, va_list args) {
	vwarnx(fmt, args);
	exit(eval);
}

void errx(int eval, const char *fmt, ...) {
	va_list args;
	va_start(args, fmt);
	vwarnx(fmt, args);
	va_end(args);
	exit(eval);
}

void verr(int eval, const char *fmt, va_list args) {
	vwarn(fmt, args);
	exit(eval);
}

void err(int eval, const char *fmt, ...) {
	va_list args;
	va_start(args, fmt);
	vwarn(fmt, args);
	va_end(args);
	exit(eval);
}

/* no users, no groups, no privileges to drop */
int setuid(uid_t uid) { (void)uid; return 0; }
int seteuid(uid_t uid) { (void)uid; return 0; }
int setgid(gid_t gid) { (void)gid; return 0; }
int setegid(gid_t gid) { (void)gid; return 0; }
int setregid(gid_t rgid, gid_t egid) { (void)rgid; (void)egid; return 0; }
int setreuid(uid_t ruid, uid_t euid) { (void)ruid; (void)euid; return 0; }

/* no-op flock: see include/sys/file.h */
int flock(int fd, int operation) {
	(void)fd;
	(void)operation;
	return 0;
}

/* No subprocesses: WASI cannot fork or exec.  Programs that try a shell
 * escape (less's '!' command, LESSOPEN preprocessors) get ENOSYS instead
 * of a link error. */
int system(const char *cmd) {
	(void)cmd;
	errno = ENOSYS;
	return -1;
}

FILE *popen(const char *cmd, const char *mode) {
	(void)cmd;
	(void)mode;
	errno = ENOSYS;
	return (FILE *)0;
}

int pclose(FILE *f) {
	(void)f;
	errno = ENOSYS;
	return -1;
}
