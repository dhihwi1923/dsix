/* seq — print a sequence of numbers. */
#include "util.h"

int main(int argc, char **argv)
{
	prog = "seq";
	double first = 1, inc = 1, last;
	if (argc == 2) last = atof(argv[1]);
	else if (argc == 3) { first = atof(argv[1]); last = atof(argv[2]); }
	else if (argc == 4) { first = atof(argv[1]); inc = atof(argv[2]); last = atof(argv[3]); }
	else { fprintf(stderr, "usage: seq LAST | seq FIRST LAST | seq FIRST INCREMENT LAST\n"); return 2; }
	if (inc == 0) { fprintf(stderr, "seq: increment must not be zero\n"); return 1; }
	int width = 0;
	if (argc >= 2) {
		/* integer sequences print without decimals, like seq(1) */
		if (first == (long)first && last == (long)last && inc == (long)inc) {
			long f = (long)first, l = (long)last;
			if (f <= l) for (long v = f; v <= l; v += (long)inc) { printf("%ld\n", v); width++; }
			else for (long v = f; v >= l; v += (long)inc) { printf("%ld\n", v); width++; }
			return 0;
		}
	}
	for (double v = first; (inc > 0) ? v <= last + 1e-9 : v >= last - 1e-9; v += inc)
		printf("%g\n", v);
	(void)width;
	return 0;
}
