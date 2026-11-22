/* head — first N lines (or bytes) of each input. */
#include "util.h"

int main(int argc, char **argv)
{
	prog = "head";
	long limit = 10;
	int bytes = 0, i = 1;
	for (; i < argc && argv[i][0] == '-' && argv[i][1]; i++) {
		if (!strcmp(argv[i], "-n") || !strcmp(argv[i], "-c")) {
			bytes = argv[i][1] == 'c';
			if (i + 1 >= argc) goto usage;
			limit = atol(argv[++i]);
		} else if (argv[i][1] >= '0' && argv[i][1] <= '9') {
			limit = atol(argv[i] + 1);
		} else {
			goto usage;
		}
	}
	int files = argc - i;
	int showName = files > 1;
	if (files == 0) { files = 1; argv[argc] = (char *)"-"; }
	for (; i < argc; i++) {
		FILE *f = bx_open(argv[i]);
		if (!f) return 1;
		if (showName) printf("%s==> %s <==\n", i > 1 ? "\n" : "", argv[i]);
		if (bytes) {
			long left = limit;
			int c;
			while (left-- > 0 && (c = getc(f)) != EOF)
				putchar(c);
		} else {
			char *line = NULL;
			size_t cap = 0;
			long n = 0;
			while (n < limit && bx_line(f, &line, &cap) >= 0) {
				printf("%s\n", line);
				n++;
			}
			free(line);
		}
		bx_close(f);
	}
	return 0;
usage:
	fprintf(stderr, "usage: head [-n N] [-c N] [FILE...]\n");
	return 2;
}
