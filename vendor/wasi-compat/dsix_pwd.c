/* A one-entry user database for DSIX wasm programs.
 *
 * Everything runs as root inside the browser, and the only thing a
 * program normally wants from passwd is the home directory (nano's file
 * browser uses getpwuid(getuid())->pw_dir).  Reading /etc/passwd would
 * be more faithful but also pointless: the kernel already treats every
 * process as root, and there are no supplementary groups to report.
 */
#include <errno.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include <pwd.h>

static struct passwd root_entry = {
	(char *)"root",
	(char *)"*",
	0,
	0,
	(char *)"root",
	(char *)"/root",
	(char *)"/bin/sh",
};

/* everything runs as root; a program that checks before writing a file
 * must not be told it lacks permission */
uid_t getuid(void) { return 0; }
uid_t geteuid(void) { return 0; }
gid_t getgid(void) { return 0; }
gid_t getegid(void) { return 0; }

char *getlogin(void) { return (char *)"root"; }

/* wasi-libc declares clock() but does not implement it, and gnulib's
 * tempname() wants it as a seed.  Wall time is a fine substitute. */
clock_t clock(void)
{
	time_t now = time(NULL);
	if (now == (time_t)-1)
		return (clock_t)-1;
	return (clock_t)now * CLOCKS_PER_SEC;
}

struct passwd *getpwuid(uid_t uid)
{
	if (uid != 0) {
		errno = ENOENT;
		return NULL;
	}
	return &root_entry;
}

struct passwd *getpwnam(const char *name)
{
	if (name == NULL || strcmp(name, "root") != 0) {
		errno = ENOENT;
		return NULL;
	}
	return &root_entry;
}

static int served;

struct passwd *getpwent(void)
{
	if (served)
		return NULL;
	served = 1;
	return &root_entry;
}

void setpwent(void) { served = 0; }
void endpwent(void) { served = 0; }
