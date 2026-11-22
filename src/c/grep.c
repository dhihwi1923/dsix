/* grep — fixed-string or POSIX-regexp search. */
#include "util.h"
#include <regex.h>
#include <ctype.h>

static int opt_i, opt_v, opt_n, opt_c, opt_l, opt_q, opt_F, opt_h;

static int match(regex_t *re, const char *pat, const char *line)
{
	if (opt_F) {
		if (!opt_i)
			return strstr(line, pat) != NULL;
		size_t n = strlen(line), m = strlen(pat);
		for (size_t i = 0; i + m <= n; i++)
			if (!strncasecmp(line + i, pat, m))
				return 1;
		return 0;
	}
	return regexec(re, line, 0, NULL, 0) == 0;
}

int main(int argc, char **argv)
{
	prog = "grep";
	int i = 1;
	for (; i < argc && argv[i][0] == '-' && argv[i][1]; i++) {
		for (const char *p = argv[i] + 1; *p; p++) {
			switch (*p) {
			case 'i': opt_i = 1; break;
			case 'v': opt_v = 1; break;
			case 'n': opt_n = 1; break;
			case 'c': opt_c = 1; break;
			case 'l': opt_l = 1; break;
			case 'q': opt_q = 1; break;
			case 'F': opt_F = 1; break;
			case 'E': break;
			case 'h': opt_h = 1; break;
			default:
				fprintf(stderr, "grep: invalid option -- '%c'\n", *p);
				return 2;
			}
		}
	}
	if (i >= argc) {
		fprintf(stderr, "usage: grep [-ivnclqF] PATTERN [FILE...]\n");
		return 2;
	}
	const char *pat = argv[i++];
	if (!opt_F) {
		/* a literal pattern is both faster and what people expect */
		if (!strpbrk(pat, ".[]()*+?{}|^$\\"))
			opt_F = 1;
	}
	int files = argc - i;
	int showName = files > 1 && !opt_h;

	regex_t re;
	if (!opt_F) {
		int flags = REG_EXTENDED | (opt_i ? REG_ICASE : 0);
		int rc = regcomp(&re, pat, flags);
		if (rc) {
			char buf[256];
			regerror(rc, &re, buf, sizeof buf);
			fprintf(stderr, "grep: %s\n", buf);
			return 2;
		}
	}

	int rc = 0;
	if (files == 0) {
		files = 1;
		argv[argc] = (char *)"-";
	}
	for (; i < argc; i++) {
		FILE *f = bx_open(argv[i]);
		if (!f) { rc = 1; continue; }
		char *line = NULL;
		size_t cap = 0;
		long lineno = 0, hits = 0;
		ssize_t n;
		while ((n = bx_line(f, &line, &cap)) >= 0) {
			lineno++;
			int m = match(opt_F ? NULL : &re, pat, line);
			if (opt_v) m = !m;
			if (!m) continue;
			hits++;
			if (opt_q) { free(line); bx_close(f); return 0; }
			if (opt_l) { printf("%s\n", argv[i]); break; }
			if (!opt_c) {
				if (showName) printf("%s:", argv[i]);
				if (opt_n) printf("%ld:", lineno);
				printf("%s\n", line);
			}
		}
		if (opt_c && !opt_l) {
			if (showName) printf("%s:", argv[i]);
			printf("%ld\n", hits);
		}
		free(line);
		bx_close(f);
	}
	if (!opt_F) regfree(&re);
	return rc;
}
