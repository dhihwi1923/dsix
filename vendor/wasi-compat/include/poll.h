/* poll.h for DSIX.
 *
 * wasi-libc has poll(2) (it becomes poll_oneoff) but no BSD INFTIM, which
 * the bsd-games tree passes as the "wait forever" timeout.
 */
#ifndef _DSIX_POLL_H
#define _DSIX_POLL_H

#include_next <poll.h>

#ifndef INFTIM
#define INFTIM	(-1)
#endif

#endif /* _DSIX_POLL_H */
