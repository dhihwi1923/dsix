/* pwd.h for DSIX.
 *
 * wasi-libc has no <pwd.h>: WASI has no users.  DSIX *does* have users
 * (/etc/passwd, login, su), so a program that asks who it is should get
 * an answer instead of failing to compile.  There is one account that
 * matters here -- uid 0 -- and the file browser only needs its home
 * directory, so that is what dsix_pwd.c answers.
 */
#ifndef _DSIX_PWD_H
#define _DSIX_PWD_H

#include <sys/types.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

struct passwd {
	char *pw_name;
	char *pw_passwd;
	uid_t pw_uid;
	gid_t pw_gid;
	char *pw_gecos;
	char *pw_dir;
	char *pw_shell;
};

struct passwd *getpwuid(uid_t);
struct passwd *getpwnam(const char *);
struct passwd *getpwent(void);
void setpwent(void);
void endpwent(void);

#ifdef __cplusplus
}
#endif

#endif
