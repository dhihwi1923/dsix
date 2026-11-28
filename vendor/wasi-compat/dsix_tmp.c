/* mkstemp/mkdtemp for DSIX.
 *
 * /tmp exists and is writable inside the browser filesystem, so these
 * can be the ordinary implementations: fill the template with random
 * characters and let O_CREAT|O_EXCL do the uniqueness check.
 */
#include <errno.h>
#include <fcntl.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#define XS 6

static unsigned long rng_state = 0x2545f491UL;

static int randomize(char *tmpl, int suffixlen)
{
	size_t len = strlen(tmpl);
	if (len < (size_t)(XS + suffixlen)) {
		errno = EINVAL;
		return -1;
	}
	char *slot = tmpl + len - suffixlen - XS;
	if (memcmp(slot, "XXXXXX", XS) != 0) {
		errno = EINVAL;
		return -1;
	}
	static const char alphabet[] =
		"abcdefghijklmnopqrstuvwxyz0123456789";
	for (int i = 0; i < XS; i++) {
		rng_state = rng_state * 1103515245UL + 12345UL;
		slot[i] = alphabet[(rng_state >> 16) % (sizeof alphabet - 1)];
	}
	return 0;
}

int mkostemps(char *tmpl, int suffixlen, int flags)
{
	if (randomize(tmpl, suffixlen) < 0)
		return -1;
	int fd = open(tmpl, O_RDWR | O_CREAT | O_EXCL | flags, 0600);
	return fd;
}

int mkstemps(char *tmpl, int suffixlen)
{
	return mkostemps(tmpl, suffixlen, 0);
}

int mkostemp(char *tmpl, int flags)
{
	return mkostemps(tmpl, 0, flags);
}

int mkstemp(char *tmpl)
{
	return mkostemps(tmpl, 0, 0);
}

char *mkdtemp(char *tmpl)
{
	if (randomize(tmpl, 0) < 0)
		return NULL;
	if (mkdir(tmpl, 0700) == 0)
		return tmpl;
	return NULL;
}
