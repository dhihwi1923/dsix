/* unistd.h for DSIX.
 *
 * WASI has no users and no process ids, but programs ask (nano calls
 * geteuid() to decide whether it may write a file).  The kernel runs
 * everything as root, so these answer 0.
 */
#ifndef _DSIX_UNISTD_H
#define _DSIX_UNISTD_H

#include_next <unistd.h>
#include <sys/types.h>

#ifdef __cplusplus
extern "C" {
#endif

uid_t getuid(void);
uid_t geteuid(void);
gid_t getgid(void);
gid_t getegid(void);

/* no fork/exec: these always fail with ENOSYS (see dsix_bsd.c) */
struct _IO_FILE;
typedef struct _IO_FILE FILE;
FILE *popen(const char *cmd, const char *mode);
int pclose(FILE *f);
int system(const char *cmd);

/* BSD program-name helpers, implemented in dsix_bsd.c next to err(3) */
void setprogname(const char *name);
const char *getprogname(void);

/* no /dev/tty to name: see dsix_termios.c */
char *ttyname(int fd);
char *ttyname_r(int fd, char *buf, size_t buflen);

#ifdef __cplusplus
}
#endif

#endif /* _DSIX_UNISTD_H */
