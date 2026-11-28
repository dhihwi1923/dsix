/* Signals for DSIX wasm programs.
 *
 * A wasm module cannot take an asynchronous signal: there is no frame to
 * interrupt and no way to run a handler between two instructions.  But
 * C code installs handlers unconditionally (ncurses for SIGWINCH, nano
 * for SIGTSTP/SIGCONT, every sane program for SIGINT), and wasi-libc's
 * emulated-signal library provides neither sigaction() nor the sigset
 * helpers.  Without them, gnulib concludes the system has no sigaction
 * and substitutes an implementation that #errors out.
 *
 * So: keep the handlers in a table, hand them back on query, never call
 * them.  The one signal that does reach a process is SIGINT (the kernel
 * queues it for the MicroPython VM hook); for everything else the
 * program simply never finds out, which is honest for a single-threaded
 * module and exactly what ncurses assumes when it never gets SIGWINCH.
 */
#include <errno.h>
#include <signal.h>
#include <string.h>

#ifndef NSIG
#define NSIG 65
#endif

static struct sigaction handlers[NSIG];
static int installed;

void dsix_signal_init(void)
{
	if (installed)
		return;
	installed = 1;
	/* defaults: SIG_DFL for everything except the ones POSIX says are
	 * ignored, which nano and ncurses both rely on */
	handlers[SIGCHLD].sa_handler = SIG_DFL;
	handlers[SIGPIPE].sa_handler = SIG_DFL;
}

int sigaction(int sig, const struct sigaction *act, struct sigaction *old)
{
	dsix_signal_init();
	if (sig < 0 || sig >= NSIG) {
		errno = EINVAL;
		return -1;
	}
	if (old)
		*old = handlers[sig];
	if (act)
		handlers[sig] = *act;
	return 0;
}

/* Nothing here can be interrupted, so a signal sent to yourself is
 * accepted and dropped.  Returning 0 keeps programs that suspend
 * themselves (nano's ^Z) from treating it as an error. */
int kill(pid_t pid, int sig)
{
	(void)pid;
	(void)sig;
	return 0;
}

int sigprocmask(int how, const sigset_t *set, sigset_t *old)
{
	(void)how;
	if (old)
		memset(old, 0, sizeof *old);
	if (set) {
		/* accepted and dropped: nothing is ever delivered anyway */
	}
	return 0;
}

int sigemptyset(sigset_t *set)
{
	if (!set) { errno = EINVAL; return -1; }
	memset(set, 0, sizeof *set);
	return 0;
}

int sigfillset(sigset_t *set)
{
	if (!set) { errno = EINVAL; return -1; }
	memset(set, 0xff, sizeof *set);
	return 0;
}

/* wasi-libc's sigset_t is a single byte (see signal.h): only the first
 * eight signals fit, and nothing is delivered anyway, so the operations
 * below are bounds-safe no-ops past that. */
#define DSIX_SIGSET_BITS ((int)(sizeof(sigset_t) * 8))

int sigaddset(sigset_t *set, int sig)
{
	if (!set || sig < 0 || sig >= NSIG) { errno = EINVAL; return -1; }
	if (sig >= DSIX_SIGSET_BITS) return 0;
	*(unsigned char *)set |= (unsigned char)(1u << sig);
	return 0;
}

int sigdelset(sigset_t *set, int sig)
{
	if (!set || sig < 0 || sig >= NSIG) { errno = EINVAL; return -1; }
	if (sig >= DSIX_SIGSET_BITS) return 0;
	*(unsigned char *)set &= (unsigned char)~(1u << sig);
	return 0;
}

int sigismember(const sigset_t *set, int sig)
{
	if (!set || sig < 0 || sig >= NSIG) { errno = EINVAL; return -1; }
	if (sig >= DSIX_SIGSET_BITS) return 0;
	return !!(*(const unsigned char *)set & (1u << sig));
}
