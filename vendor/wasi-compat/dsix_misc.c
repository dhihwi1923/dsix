/* Odds and ends wasi-libc does not have.
 *
 * umask(): WASI has no permission bits.  Everything in DSIX runs as root
 * inside a browser-owned filesystem, so there is nothing to mask; the old
 * mask (0) is reported so a program that restores it behaves.
 */
#include <sys/stat.h>

mode_t umask(mode_t mask) {
	(void)mask;
	return 0;
}
