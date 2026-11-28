/* sys/wait.h for DSIX.
 *
 * WASI has no processes to wait for (fork does not exist), but plenty of
 * portable code includes this header for the WIFEXITED/WEXITSTATUS
 * macros.  nano only reaches its waitpid() calls in the external
 * speller/linter/formatter paths, which are disabled in the DSIX build,
 * so the macros are all that is really needed -- the prototypes exist so
 * that an accidental call fails at link time instead of silently.
 */
#ifndef _DSIX_SYS_WAIT_H
#define _DSIX_SYS_WAIT_H

#include <sys/types.h>

#ifdef __cplusplus
extern "C" {
#endif

#define WNOHANG   1
#define WUNTRACED 2
#define WCONTINUED 8

#define WIFEXITED(status)   (((status) & 0x7f) == 0)
#define WEXITSTATUS(status) (((status) & 0xff00) >> 8)
#define WIFSIGNALED(status) ((((status) & 0x7f) + 1) >= 2)
#define WTERMSIG(status)    ((status) & 0x7f)
#define WIFSTOPPED(status)  (((status) & 0xff) == 0x7f)
#define WSTOPSIG(status)    WEXITSTATUS(status)
#define WCOREDUMP(status)   ((status) & 0x80)

pid_t wait(int *);
pid_t waitpid(pid_t, int *, int);

#ifdef __cplusplus
}
#endif

#endif
