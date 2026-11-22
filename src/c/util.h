/* Small helpers shared by the C tools. */
#ifndef BX_UTIL_H
#define BX_UTIL_H

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <unistd.h>

static const char *prog = "tool";

/* Flush stdout before the process goes away: the kernel reaps a task as
 * soon as it exits, so anything left in stdio's buffer would be lost.
 * (Unbuffered stdout would be simpler but costs one syscall per printf,
 * which made `sort` twenty times slower.) */
__attribute__((destructor)) static void bx_flush_stdout(void)
{
	fflush(stdout);
}

/* libc sees fd 1 as a character device (our tty), so it would line-buffer
 * and turn every line into a syscall: `sort` of 20k lines spent 3 s doing
 * that.  Buffer explicitly instead. */
__attribute__((constructor)) static void bx_stdout_buffer(void)
{
	setvbuf(stdout, NULL, _IOFBF, 65536);
}

/* Open a tool input: "-" or no name means stdin. */
static FILE *bx_open(const char *path)
{
	if (!path || strcmp(path, "-") == 0)
		return stdin;
	FILE *f = fopen(path, "r");
	if (!f)
		fprintf(stderr, "%s: %s: %s\n", prog, path, strerror(errno));
	return f;
}

static void bx_close(FILE *f)
{
	if (f && f != stdin)
		fclose(f);
}

/* getline() wrapper that grows the buffer; returns length or -1. */
static ssize_t bx_line(FILE *f, char **buf, size_t *cap)
{
	ssize_t n = getline(buf, cap, f);
	if (n < 0)
		return -1;
	if (n > 0 && (*buf)[n - 1] == '\n')
		(*buf)[--n] = '\0';
	return n;
}

static int bx_is_stdin(const char *path)
{
	return !path || strcmp(path, "-") == 0;
}

#endif
