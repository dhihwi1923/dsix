/* tr — translate or delete characters, with a-z style ranges. */
#include "util.h"

static void expand(const char *set, char *out, int *len)
{
	*len = 0;
	for (int i = 0; set[i]; i++) {
		if (set[i + 1] == '-' && set[i + 2]) {
			for (char c = set[i]; c <= set[i + 2]; c++)
				out[(*len)++] = c;
			i += 2;
		} else {
			out[(*len)++] = set[i];
		}
	}
}

int main(int argc, char **argv)
{
	prog = "tr";
	int del = 0, squeeze = 0, i = 1;
	for (; i < argc && argv[i][0] == '-' && argv[i][1]; i++) {
		for (const char *p = argv[i] + 1; *p; p++) {
			if (*p == 'd') del = 1;
			else if (*p == 's') squeeze = 1;
			else { fprintf(stderr, "tr: invalid option -- '%c'\n", *p); return 2; }
		}
	}
	if (i >= argc) {
		fprintf(stderr, "usage: tr [-ds] SET1 [SET2]\n");
		return 2;
	}
	char set1[1024], set2[1024];
	int n1, n2 = 0;
	expand(argv[i], set1, &n1);
	if (i + 1 < argc)
		expand(argv[i + 1], set2, &n2);

	int table[256];
	for (int c = 0; c < 256; c++) table[c] = -1;
	for (int k = 0; k < n1; k++) {
		unsigned char c = (unsigned char)set1[k];
		if (del) table[c] = -2;
		else if (n2) {
			int j = k < n2 ? k : n2 - 1;
			table[c] = (unsigned char)set2[j];
		}
	}

	int last = -1, c;
	while ((c = getchar()) != EOF) {
		int out = table[(unsigned char)c];
		if (out == -2) continue;
		if (out >= 0) c = out;
		if (squeeze) {
			int isin = 0;
			for (int k = 0; k < n1; k++)
				if ((unsigned char)set1[k] == (unsigned char)c) { isin = 1; break; }
			if (isin && last == c) continue;
		}
		putchar(c);
		last = c;
	}
	return 0;
}
