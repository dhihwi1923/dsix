/* wc — count lines, words, bytes, chars. */
#include "util.h"
#include <ctype.h>

static int do_file(const char *path, int wantL, int wantW, int wantC, int wantM,
		long *tl, long *tw, long *tc, int printName)
{
	FILE *f = bx_open(path);
	if (!f)
		return 1;

	long lines = 0, words = 0, bytes = 0, chars = 0;
	int inword = 0, c;
	while ((c = getc(f)) != EOF) {
		bytes++;
		if ((c & 0xC0) != 0x80)
			chars++;              /* count UTF-8 lead bytes */
		if (c == '\n')
			lines++;
		if (isspace(c)) {
			inword = 0;
		} else if (!inword) {
			inword = 1;
			words++;
		}
	}
	bx_close(f);

	if (wantL) printf("%7ld", lines);
	if (wantW) printf("%7ld", words);
	if (wantC) printf("%7ld", bytes);
	if (wantM) printf("%7ld", chars);
	if (printName) printf(" %s", bx_is_stdin(path) ? "-" : path);
	putchar('\n');

	*tl += lines; *tw += words; *tc += bytes;
	return 0;
}

int main(int argc, char **argv)
{
	int wantL = 0, wantW = 0, wantC = 0, wantM = 0, i = 1;
	prog = "wc";
	for (; i < argc && argv[i][0] == '-' && argv[i][1]; i++) {
		for (const char *p = argv[i] + 1; *p; p++) {
			switch (*p) {
			case 'l': wantL = 1; break;
			case 'w': wantW = 1; break;
			case 'c': wantC = 1; break;
			case 'm': wantM = 1; break;
			default:
				fprintf(stderr, "wc: invalid option -- '%c'\n", *p);
				return 2;
			}
		}
	}
	if (!wantL && !wantW && !wantC && !wantM)
		wantL = wantW = wantC = 1;

	int files = argc - i;
	long tl = 0, tw = 0, tc = 0;
	int rc = 0;
	if (files == 0) {
		do_file(NULL, wantL, wantW, wantC, wantM, &tl, &tw, &tc, 0);
	} else {
		for (; i < argc; i++)
			if (do_file(argv[i], wantL, wantW, wantC, wantM, &tl, &tw, &tc, files > 1))
				rc = 1;
		if (files > 1) {
			if (wantL) printf("%7ld", tl);
			if (wantW) printf("%7ld", tw);
			if (wantC) printf("%7ld", tc);
			if (wantM) printf("%7ld", tc);
			printf(" total\n");
		}
	}
	return rc;
}
