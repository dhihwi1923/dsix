/* sys/file.h for DSIX.
 *
 * The BSD flock(2) interface.  WASI has neither flock nor the fcntl()
 * record locks, so dsix_bsd.c implements it as "always succeed": DSIX
 * has one writable layer shared by every process, and the programs that
 * lock a score file write it in one go anyway.
 */
#ifndef _DSIX_SYS_FILE_H
#define _DSIX_SYS_FILE_H

#ifdef __cplusplus
extern "C" {
#endif

#define LOCK_SH		0x01	/* shared lock */
#define LOCK_EX		0x02	/* exclusive lock */
#define LOCK_NB		0x04	/* don't block */
#define LOCK_UN		0x08	/* unlock */

int flock(int fd, int operation);

#ifdef __cplusplus
}
#endif

#endif /* _DSIX_SYS_FILE_H */
