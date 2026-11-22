/* uniq — collapse adjacent duplicate lines: -c count, -d only dups, -u only uniques. */
#include "util.h"

int main(int argc, char **argv)
{
	prog = "uniq";
	int count = 0, onlyDup = 0, onlyUniq = 0, i = 1;
	for (; i < argc && argv[i][0] == '-'; i++) {
		if (!strcmp(argv[i], "-c")) count = 1;
		else if (!strcmp(argv[i], "-d")) onlyDup = 1;
		else if (!strcmp(argv[i], "-u")) onlyUniq = 1;
		else if (argv[i][1]) {
			fprintf(stderr, "uniq: invalid option \"%s\"\n", argv[i]);
			return 2;
		} else break;
	}
	FILE *f = i < argc ? bx_open(argv[i]) : stdin;
	if (!f) return 1;

	char *line = NULL, *prev = NULL;
	size_t cap = 0, pcap = 0;
	long run = 0;
	while (bx_line(f, &line, &cap) >= 0) {
		if (prev && !strcmp(prev, line)) { run++; continue; }
		if (prev) {
			if (!(onlyDup && run < 2) && !(onlyUniq && run > 1))
				printf(count ? "%7ld %s\n" : "%s\n", run, prev);
			else if (count && ((onlyDup && run >= 2) || (onlyUniq && run == 1)))
				printf("%7ld %s\n", run, prev);
		}
		free(prev);
		prev = strdup(line);
		pcap = cap;
		run = 1;
	}
	if (prev) {
		if (!(onlyDup && run < 2) && !(onlyUniq && run > 1))
			printf(count ? "%7ld %s\n" : "%s\n", run, prev);
		free(prev);
	}
	free(line);
	(void)pcap;
	if (f != stdin) fclose(f);
	return 0;
}
