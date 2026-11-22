/* hello — the smallest useful thing a C program can do here. */
#include <stdio.h>

__attribute__((destructor)) static void flush_out(void) { fflush(stdout); }

int main(int argc, char **argv) {
	const char *who = argc > 1 ? argv[1] : "world";
	printf("hello, %s\n", who);
	fprintf(stderr, "hello says: this went to stderr\n");
	return 0;
}
