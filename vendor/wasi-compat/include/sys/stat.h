/* sys/stat.h for DSIX.
 *
 * WASI has no permissions, so umask() does not exist.  Programs written
 * for a real Unix call it before creating a file (tt does, for its
 * high-score table); a stub keeps them linking without pretending the
 * mode bits mean anything.
 */
#ifndef _DSIX_SYS_STAT_H
#define _DSIX_SYS_STAT_H

#include_next <sys/stat.h>

#ifdef __cplusplus
extern "C" {
#endif

mode_t umask(mode_t mask);

#ifdef __cplusplus
}
#endif

#endif /* _DSIX_SYS_STAT_H */
