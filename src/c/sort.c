/* sort — line sorting with -r / -n / -u / -f. */
#include "util.h"
#include <ctype.h>

static int opt_r, opt_n, opt_u, opt_f;

static int cmp(const void *pa, const void *pb)
{
	const char *a = *(const char *const *)pa;
	const char *b = *(const char *const *)pb;
	int r;
	if (opt_n) {
		double x = atof(a), y = atof(b);
		r = (x < y) ? -1 : (x > y) ? 1 : 0;
	} else if (opt_f) {
		r = strcasecmp(a, b);
	} else {
		r = strcmp(a, b);
	}
	return opt_r ? -r : r;
}

int main(int argc, char **argv)
{
	prog = "sort";
	int i = 1;
	for (; i < argc && argv[i][0] == '-' && argv[i][1]; i++) {
		for (const char *p = argv[i] + 1; *p; p++) {
			switch (*p) {
			case 'r': opt_r = 1; break;
			case 'n': case 'g': opt_n = 1; break;
			case 'u': opt_u = 1; break;
			case 'f': opt_f = 1; break;
			default:
				fprintf(stderr, "sort: invalid option -- '%c'\n", *p);
				return 2;
			}
		}
	}
	int files = argc - i;
	if (files == 0) { files = 1; argv[argc] = (char *)"-"; }

	char **lines = NULL;
	size_t n = 0, cap = 0;
	for (; i < argc; i++) {
		FILE *f = bx_open(argv[i]);
		if (!f) return 1;
		char *line = NULL;
		size_t lcap = 0;
		while (bx_line(f, &line, &lcap) >= 0) {
			if (n == cap) {
				cap = cap ? cap * 2 : 256;
				lines = realloc(lines, cap * sizeof(char *));
				if (!lines) { perror("sort"); return 1; }
			}
			lines[n++] = strdup(line);
		}
		free(line);
		bx_close(f);
	}
	qsort(lines, n, sizeof(char *), cmp);
	for (size_t k = 0; k < n; k++) {
		if (opt_u && k > 0 && cmp(&lines[k - 1], &lines[k]) == 0) {
			free(lines[k]);
			continue;
		}
		printf("%s\n", lines[k]);
		free(lines[k]);
	}
	free(lines);
	return 0;
}
