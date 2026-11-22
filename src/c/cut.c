/* cut — -d DELIM -f LIST and -c LIST (ranges like 1,3-5). */
#include "util.h"

static int *list, listlen;

static void parse_list(const char *spec)
{
	list = malloc(sizeof(int) * 1024);
	listlen = 0;
	char *copy = strdup(spec), *tok, *save = NULL;
	for (tok = strtok_r(copy, ",", &save); tok; tok = strtok_r(NULL, ",", &save)) {
		int a, b;
		char *dash = strchr(tok, '-');
		if (dash && dash != tok) {
			*dash = '\0';
			a = atoi(tok);
			b = atoi(dash + 1);
			for (int n = a; n <= b && listlen < 1024; n++)
				list[listlen++] = n;
		} else if (dash == tok) {
			a = 1;
			b = atoi(tok + 1);
			for (int n = a; n <= b && listlen < 1024; n++)
				list[listlen++] = n;
		} else {
			list[listlen++] = atoi(tok);
		}
	}
	free(copy);
}

int main(int argc, char **argv)
{
	prog = "cut";
	char delim = '\t';
	const char *fields = NULL, *chars = NULL;
	int i = 1;
	for (; i < argc && argv[i][0] == '-'; i++) {
		const char *a = argv[i];
		if (!strncmp(a, "-d", 2)) {
			if (a[2]) delim = a[2];
			else if (++i < argc) delim = argv[i][0];
		} else if (!strncmp(a, "-f", 2)) {
			fields = a[2] ? a + 2 : (++i < argc ? argv[i] : NULL);
		} else if (!strncmp(a, "-c", 2)) {
			chars = a[2] ? a + 2 : (++i < argc ? argv[i] : NULL);
		} else if (!strcmp(a, "-s")) {
			/* accepted, no effect (matches the JS tool) */
		} else {
			fprintf(stderr, "cut: invalid option \"%s\"\n", a);
			return 2;
		}
	}
	if (!fields && !chars) {
		fprintf(stderr, "usage: cut -d DELIM -f LIST [FILE...]\n   or: cut -c LIST [FILE...]\n");
		return 1;
	}
	parse_list(fields ? fields : chars);

	int files = argc - i;
	if (files == 0) { files = 1; argv[argc] = (char *)"-"; }
	for (; i < argc; i++) {
		FILE *f = bx_open(argv[i]);
		if (!f) return 1;
		char *line = NULL;
		size_t cap = 0;
		while (bx_line(f, &line, &cap) >= 0) {
			if (chars) {
				size_t len = strlen(line);
				for (int k = 0; k < listlen; k++) {
					size_t idx = (size_t)(list[k] - 1);
					if (idx < len)
						putchar(line[idx]);
				}
				putchar('\n');
			} else {
				char *copy = strdup(line), *save = NULL;
				char *tok = strtok_r(copy, (char[]){delim, 0}, &save);
				int field = 1, first = 1;
				while (tok) {
					for (int k = 0; k < listlen; k++) {
						if (list[k] == field) {
							if (!first) putchar(delim);
							fputs(tok, stdout);
							first = 0;
							break;
						}
					}
					tok = strtok_r(NULL, (char[]){delim, 0}, &save);
					field++;
				}
				putchar('\n');
				free(copy);
			}
		}
		free(line);
		bx_close(f);
	}
	return 0;
}
