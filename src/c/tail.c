/* tail — last N lines (or bytes) of each input. */
#include "util.h"

static char **lines;
static size_t nlines, caplines;

static void remember(const char *s)
{
	if (nlines == caplines) {
		caplines = caplines ? caplines * 2 : 256;
		lines = realloc(lines, caplines * sizeof(char *));
		if (!lines) { perror("tail"); exit(1); }
	}
	lines[nlines++] = strdup(s);
}

int main(int argc, char **argv)
{
	prog = "tail";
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
	if (files == 0) { files = 1; argv[argc] = (char *)"-"; }
	for (; i < argc; i++) {
		FILE *f = bx_open(argv[i]);
		if (!f) return 1;
		if (bytes) {
			char buf[4096];
			size_t n;
			char *all = NULL;
			size_t len = 0;
			while ((n = fread(buf, 1, sizeof buf, f)) > 0) {
				all = realloc(all, len + n);
				memcpy(all + len, buf, n);
				len += n;
			}
			size_t start = (size_t)limit < len ? len - (size_t)limit : 0;
			fwrite(all + start, 1, len - start, stdout);
			free(all);
		} else {
			char *line = NULL;
			size_t cap = 0;
			while (bx_line(f, &line, &cap) >= 0)
				remember(line);
			free(line);
			size_t start = (size_t)limit < nlines ? nlines - (size_t)limit : 0;
			for (size_t k = start; k < nlines; k++) {
				printf("%s\n", lines[k]);
				free(lines[k]);
			}
			nlines = 0;
		}
		bx_close(f);
	}
	return 0;
usage:
	fprintf(stderr, "usage: tail [-n N] [-c N] [FILE...]\n");
	return 2;
}
