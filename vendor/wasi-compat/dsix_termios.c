/* termios/ioctl for DSIX wasm programs.
 *
 * Two traps carry everything the kernel's tty knows:
 *   902 dsix_winsize(fd, ptr)      -> struct winsize (4 x u16)
 *   903 dsix_termios(fd, op, ptr)  -> op 0: read lflag, op 1: write it
 *
 * Everything else here is bookkeeping so that code written against
 * POSIX keeps working: the flags we cannot honour (IXON, OPOST, baud
 * rates, ...) are reported as the kernel's fixed defaults instead of
 * being probed for, and setting them is a no-op rather than an error.
 *
 * Build: this file is compiled into every program that needs it (see
 * scripts/build-wasm.mjs), not installed as a shared library.
 */
#include <errno.h>
#include <stdarg.h>
#include <string.h>
#include <unistd.h>

#include <termios.h>
#include <sys/ioctl.h>

__attribute__((import_module("env"), import_name("dsix_termios")))
int __dsix_termios(int fd, int op, void *ptr);

__attribute__((import_module("env"), import_name("dsix_winsize")))
int __dsix_winsize(int fd, void *ptr);

int tcgetattr(int fd, struct termios *t) {
	if (t == NULL) {
		errno = EINVAL;
		return -1;
	}
	memset(t, 0, sizeof *t);
	int r = __dsix_termios(fd, 0, &t->c_lflag);
	if (r < 0) {
		errno = -r;
		return -1;
	}

	/* what the line discipline actually does, reported as if it were a
	 * normal terminal */
	t->c_iflag = ICRNL | IXON | IUTF8;
	t->c_oflag = OPOST | ONLCR;
	t->c_cflag = B38400 | CS8 | CREAD | HUPCL;
	t->c_cc[VINTR] = 3;
	t->c_cc[VQUIT] = 28;
	t->c_cc[VERASE] = 127;
	t->c_cc[VKILL] = 21;
	t->c_cc[VEOF] = 4;
	t->c_cc[VSTART] = 17;
	t->c_cc[VSTOP] = 19;
	t->c_cc[VSUSP] = 26;
	t->c_cc[VREPRINT] = 18;
	t->c_cc[VWERASE] = 23;
	t->c_cc[VLNEXT] = 22;
	t->c_cc[VMIN] = 1;      /* blocking reads: the kernel's raw path
	                         * returns as soon as one byte is there */
	t->c_cc[VTIME] = 0;
	t->c_ispeed = t->c_ospeed = B38400;
	return 0;
}

int tcsetattr(int fd, int actions, const struct termios *t) {
	(void)actions;          /* TCSANOW / TCSADRAIN / TCSAFLUSH: the
	                         * kernel applies the mode immediately */
	if (t == NULL) {
		errno = EINVAL;
		return -1;
	}
	unsigned int lflag = t->c_lflag;
	int r = __dsix_termios(fd, 1, &lflag);
	if (r < 0) {
		errno = -r;
		return -1;
	}
	return 0;
}

void cfmakeraw(struct termios *t) {
	if (t == NULL)
		return;
	t->c_iflag &= ~(IGNBRK | BRKINT | PARMRK | ISTRIP | INLCR | IGNCR |
	                ICRNL | IXON);
	t->c_oflag &= ~OPOST;
	t->c_lflag &= ~(ECHO | ECHONL | ICANON | ISIG | IEXTEN);
	t->c_cflag &= ~(CSIZE | PARENB);
	t->c_cflag |= CS8;
	t->c_cc[VMIN] = 1;
	t->c_cc[VTIME] = 0;
}

speed_t cfgetospeed(const struct termios *t) { return t ? t->c_ospeed : B38400; }
speed_t cfgetispeed(const struct termios *t) { return t ? t->c_ispeed : B38400; }

int cfsetospeed(struct termios *t, speed_t s) {
	if (t == NULL) { errno = EINVAL; return -1; }
	t->c_ospeed = s;
	t->c_cflag = (t->c_cflag & ~CBAUD) | (s & CBAUD);
	return 0;
}

int cfsetispeed(struct termios *t, speed_t s) {
	if (t == NULL) { errno = EINVAL; return -1; }
	t->c_ispeed = s;
	return 0;
}

int tcsendbreak(int fd, int duration) { (void)fd; (void)duration; return 0; }
int tcdrain(int fd) { (void)fd; return 0; }
int tcflush(int fd, int queue) { (void)fd; (void)queue; return 0; }
int tcflow(int fd, int action) { (void)fd; (void)action; return 0; }

int ioctl(int fd, int request, ...) {
	va_list ap;
	void *arg = NULL;

	va_start(ap, request);
	arg = va_arg(ap, void *);
	va_end(ap);

	switch (request) {
	case TIOCGWINSZ:
		if (arg == NULL) { errno = EINVAL; return -1; }
		if (__dsix_winsize(fd, arg) < 0) {
			errno = ENOTTY;
			return -1;
		}
		return 0;
	case TCGETS:
		return tcgetattr(fd, (struct termios *)arg);
	case TCSETS:
	case TCSETSW:
	case TCSETSF:
		return tcsetattr(fd, TCSANOW, (const struct termios *)arg);
	default:
		/* FIONREAD and friends: report "empty, would block" rather
		 * than pretending the call is a tty request we mishandle */
		errno = ENOTTY;
		return -1;
	}
}

/* WASI has no /dev entries to name, and no way to open the controlling
 * terminal by path.  Programs use ttyname() to reopen the terminal for a
 * window-size query (cmatrix does, on SIGWINCH); answering NULL makes them
 * keep the size they already have instead of failing loudly. */
char *ttyname(int fd) {
	(void)fd;
	return NULL;
}

char *ttyname_r(int fd, char *buf, size_t buflen) {
	(void)fd;
	if (buflen) buf[0] = '\0';
	return NULL;
}
