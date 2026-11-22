/* cat — concatenate files (or stdin) to stdout. */
#include "util.h"

int main(int argc, char **argv)
{
	prog = "cat";
	int i = 1, rc = 0;
	for (; i < argc && argv[i][0] == '-' && argv[i][1]; i++) {
		if (!strcmp(argv[i], "-u"))
			continue;            /* unbuffered: we are unbuffered anyway */
		break;
	}

	if (i == argc) {
		char buf[8192];
		size_t n;
		while ((n = fread(buf, 1, sizeof buf, stdin)) > 0)
			fwrite(buf, 1, n, stdout);
		return ferror(stdin) ? 1 : 0;
	}

	for (; i < argc; i++) {
		FILE *f = bx_open(argv[i]);
		if (!f) { rc = 1; continue; }
		char buf[8192];
		size_t n;
		while ((n = fread(buf, 1, sizeof buf, f)) > 0)
			fwrite(buf, 1, n, stdout);
		if (ferror(f)) {
			fprintf(stderr, "cat: %s: %s\n", argv[i], strerror(errno));
			rc = 1;
		}
		bx_close(f);
	}
	return rc;
}
