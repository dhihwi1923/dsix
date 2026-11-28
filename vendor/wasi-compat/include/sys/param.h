/* sys/param.h for DSIX.
 *
 * BSD programs include this for MAXPATHLEN, the bit macros and (on BSD)
 * the tty defaults, so pull those in and add the common definitions that
 * wasi-libc does not have.
 */
#ifndef _DSIX_SYS_PARAM_H
#define _DSIX_SYS_PARAM_H

#if defined(__has_include_next)
# if __has_include_next(<sys/param.h>)
#  include_next <sys/param.h>
# endif
#endif

#include <limits.h>
#include <sys/ttydefaults.h>

#ifndef MAXPATHLEN
#define MAXPATHLEN	PATH_MAX
#endif
#ifndef MAXBSIZE
#define MAXBSIZE	65536
#endif
#ifndef DEV_BSIZE
#define DEV_BSIZE	512
#endif
#ifndef NBBY
#define NBBY		8
#endif
#ifndef NOGROUP
#define NOGROUP		(-1)
#endif

#ifndef MIN
#define MIN(a, b)	((a) < (b) ? (a) : (b))
#endif
#ifndef MAX
#define MAX(a, b)	((a) > (b) ? (a) : (b))
#endif

#ifndef howmany
#define howmany(x, y)	(((x) + ((y) - 1)) / (y))
#endif
#ifndef roundup
#define roundup(x, y)	((((x) + ((y) - 1)) / (y)) * (y))
#endif
#ifndef rounddown
#define rounddown(x, y)	(((x) / (y)) * (y))
#endif
#ifndef powerof2
#define powerof2(x)	((((x) - 1) & (x)) == 0)
#endif

#define setbit(a, i)	((a)[(i) / NBBY] |= 1 << ((i) % NBBY))
#define clrbit(a, i)	((a)[(i) / NBBY] &= ~(1 << ((i) % NBBY)))
#define isset(a, i)	((a)[(i) / NBBY] & (1 << ((i) % NBBY)))
#define isclr(a, i)	(((a)[(i) / NBBY] & (1 << ((i) % NBBY))) == 0)

#endif /* _DSIX_SYS_PARAM_H */
