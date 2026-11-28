/* signal.h for DSIX.
 *
 * wasi-libc keeps the POSIX signal surface behind
 * `#ifdef __wasilibc_unmodified_upstream`, so under WASI there is no
 * sigset_t, no struct sigaction and no sigaction(): only SIG* numbers
 * and signal()/raise() (the latter from -lwasi-emulated-signal).
 *
 * ncurses and nano both install handlers, and gnulib refuses to build
 * at all when it cannot find sigaction.  So we include the real header
 * and add the missing declarations; dsix_signal.c implements them by
 * remembering the handlers and never calling them (a wasm module cannot
 * be interrupted).
 */
#ifndef _DSIX_SIGNAL_H
#define _DSIX_SIGNAL_H

#ifndef _WASI_EMULATED_SIGNAL
#define _WASI_EMULATED_SIGNAL 1
#endif

#include_next <signal.h>

/* wasi-libc ships a placeholder sigset_t (one byte, in sys/types.h),
 * but only some headers pull it in, so the type has to exist no matter
 * which of <sys/types.h> / <signal.h> comes first.  A repeated typedef
 * of the same type is legal. */
#include <sys/types.h>
typedef unsigned char sigset_t;

#ifndef NSIG
#define NSIG 65
#endif

typedef struct {
	int si_signo;
	int si_errno;
	int si_code;
} siginfo_t;

struct sigaction {
	union {
		void (*sa_handler)(int);
		void (*sa_sigaction)(int, void *, void *);
	} __sa_handler;
	sigset_t sa_mask;
	int sa_flags;
	void (*sa_restorer)(void);
};

#define sa_handler __sa_handler.sa_handler
#define sa_sigaction __sa_handler.sa_sigaction

#define SA_NOCLDSTOP 1
#define SA_NOCLDWAIT 2
#define SA_SIGINFO   4
#define SA_ONSTACK   0x08000000
#define SA_RESTART   0x10000000
#define SA_NODEFER   0x40000000
#define SA_RESETHAND 0x80000000

#define SIG_BLOCK   0
#define SIG_UNBLOCK 1
#define SIG_SETMASK 2

#ifdef __cplusplus
extern "C" {
#endif

int sigaction(int, const struct sigaction *, struct sigaction *);
/* declared by the real header only in the "unmodified upstream" branch */
int kill(pid_t, int);
int sigprocmask(int, const sigset_t *, sigset_t *);
int sigemptyset(sigset_t *);
int sigfillset(sigset_t *);
int sigaddset(sigset_t *, int);
int sigdelset(sigset_t *, int);
int sigismember(const sigset_t *, int);

#ifdef __cplusplus
}
#endif

#endif /* _DSIX_SIGNAL_H */
