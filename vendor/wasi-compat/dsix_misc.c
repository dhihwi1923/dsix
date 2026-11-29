/* Odds and ends wasi-libc does not have.
 *
 * umask(): WASI has no permission bits, but DSIX does (see
 * docs/PERMISSIONS.md) and the kernel applies its own mask to open(2) and
 * mkdir(2).  Reporting 022 is the truth; *setting* it is not implemented
 * -- a program that wants 077 would have to pass that mode to the kernel,
 * which masks it again with 022.  Nothing in the image relies on that.
 */
#include <sys/stat.h>

mode_t umask(mode_t mask) {
	(void)mask;
	return 022;
}
