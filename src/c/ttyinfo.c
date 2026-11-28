// ttyinfo -- what the terminal looks like from inside a wasm program.
//
//   ttyinfo          window size, termios flags, isatty()
//   ttyinfo raw      switch to raw mode, show what the arrow keys send,
//                    put the terminal back the way it was
//
// This exists because a curses program needs exactly these three things
// (size, mode, unprocessed keys) and there was no way to check them from
// C before.  `ttyinfo raw` is the acceptance test for the DSIX termios
// shim: press arrows, ESC, ^C, then Enter to leave.
#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include <termios.h>
#include <sys/ioctl.h>

static void show_flags(const char *tag, const struct termios *t)
{
	printf("%s icanon=%d echo=%d isig=%d vmin=%d vtime=%d\n", tag,
	       !!(t->c_lflag & ICANON), !!(t->c_lflag & ECHO),
	       !!(t->c_lflag & ISIG), t->c_cc[VMIN], t->c_cc[VTIME]);
}

int main(int argc, char **argv)
{
	struct winsize ws;
	struct termios t;

	memset(&ws, 0, sizeof ws);
	if (ioctl(0, TIOCGWINSZ, &ws) == 0)
		printf("winsize  rows=%u cols=%u\n", ws.ws_row, ws.ws_col);
	else
		printf("winsize  ioctl failed\n");

	if (tcgetattr(0, &t) == 0)
		show_flags("termios ", &t);
	else
		printf("termios  tcgetattr failed\n");

	printf("isatty   0=%d 1=%d 2=%d\n", isatty(0), isatty(1), isatty(2));

	if (argc < 2 || strcmp(argv[1], "raw") != 0)
		return 0;

	/* keep the "before" copy so the test can prove the mode is restored */
	struct termios saved = t;
	struct termios raw = t;
	cfmakeraw(&raw);
	if (tcsetattr(0, TCSANOW, &raw) != 0) {
		printf("raw: tcsetattr failed\n");
		return 1;
	}
	tcgetattr(0, &t);
	show_flags("raw     ", &t);
	printf("press keys (Enter to finish):\n");
	fflush(stdout);

	char buf[64];
	int n = read(0, buf, sizeof buf);
	printf("read    n=%d:", n);
	for (int i = 0; i < n; i++) {
		unsigned char c = (unsigned char)buf[i];
		if (c == '\r' || c == '\n')
			printf(" \\n");
		else if (c == 27)
			printf(" ESC");
		else if (c < 32)
			printf(" ^%c", c + 64);
		else if (c < 127)
			printf(" %c", c);
		else
			printf(" 0x%02x", c);
	}
	printf("\n");

	tcsetattr(0, TCSANOW, &saved);
	tcgetattr(0, &t);
	show_flags("restored", &t);
	return 0;
}
