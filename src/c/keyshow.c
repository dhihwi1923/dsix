/* keyshow -- print exactly what the terminal delivers, byte by byte.
 *
 * When a full-screen program "does not respond to the keyboard" there are
 * two very different possibilities: the keys never reach the process, or
 * they reach it in a shape it does not understand (split escape
 * sequences, wrong encoding, nothing at all).  This prints every read(2)
 * as one line: how many bytes arrived together, their hex, and the delay
 * since the previous read, so the difference is visible instead of
 * guessed.
 *
 *   keyshow [SECONDS]      (default: stop after 5 s of silence)
 */
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <termios.h>
#include <time.h>
#include <unistd.h>
#include <sys/select.h>

static double now_ms(void) {
	struct timespec ts;
	clock_gettime(CLOCK_MONOTONIC, &ts);
	return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

int main(int argc, char **argv) {
	int idle = argc > 1 ? atoi(argv[1]) : 5;
	if (idle <= 0) idle = 5;

	struct termios saved, raw;
	if (tcgetattr(STDIN_FILENO, &saved) < 0) {
		perror("keyshow: tcgetattr");
		return 1;
	}
	raw = saved;
	raw.c_lflag &= ~(ICANON | ECHO);
	raw.c_cc[VMIN] = 1;
	raw.c_cc[VTIME] = 0;
	if (tcsetattr(STDIN_FILENO, TCSANOW, &raw) < 0) {
		perror("keyshow: tcsetattr");
		return 1;
	}

	printf("\r\nkeyshow: press keys -- %d s of silence ends it\r\n", idle);
	printf("         (each line = one read(2); 'q' also quits)\r\n");
	fflush(stdout);

	int chunks = 0, total = 0;
	double t0 = now_ms(), last = t0;
	for (;;) {
		fd_set fds;
		struct timeval tv = { idle, 0 };
		FD_ZERO(&fds);
		FD_SET(STDIN_FILENO, &fds);
		int r = select(STDIN_FILENO + 1, &fds, NULL, NULL, &tv);
		if (r < 0) {
			if (errno == EINTR) continue;
			perror("keyshow: select");
			break;
		}
		if (r == 0) { printf("\r\n(no key for %d s)\r\n", idle); break; }

		unsigned char buf[64];
		ssize_t n = read(STDIN_FILENO, buf, sizeof(buf));
		if (n <= 0) break;

		double t = now_ms();
		printf("%6.0f ms  +%4.0f ms  %2zd byte(s):", t - t0, t - last, n);
		for (ssize_t i = 0; i < n; i++) printf(" %02x", buf[i]);
		printf("  |");
		for (ssize_t i = 0; i < n; i++) {
			unsigned char c = buf[i];
			putchar(c >= 0x20 && c < 0x7f ? c : '.');
		}
		printf("|\r\n");
		fflush(stdout);
		chunks++;
		total += (int)n;
		last = t;
		if (n == 1 && (buf[0] == 'q' || buf[0] == 0x03)) break;
	}

	tcsetattr(STDIN_FILENO, TCSANOW, &saved);
	printf("\r\nkeyshow: %d chunk(s), %d byte(s), %.0f ms total\r\n",
	       chunks, total, now_ms() - t0);
	fflush(stdout);
	return 0;
}
