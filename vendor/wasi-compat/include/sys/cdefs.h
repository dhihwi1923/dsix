/* sys/cdefs.h for DSIX.
 *
 * wasi-libc is musl-derived and has no <sys/cdefs.h>, but the BSD
 * sources (bsd-games and friends) include it for the RCS-id and
 * attribute macros.  Define the handful they actually use.
 */
#ifndef _DSIX_SYS_CDEFS_H
#define _DSIX_SYS_CDEFS_H

#ifdef __cplusplus
# define __BEGIN_DECLS	extern "C" {
# define __END_DECLS	}
#else
# define __BEGIN_DECLS
# define __END_DECLS
#endif

#ifndef __P
# ifdef __STDC__
#  define __P(args)	args
# else
#  define __P(args)	()
# endif
#endif

#ifndef __unused
# define __unused	__attribute__((__unused__))
#endif
#ifndef __dead
# define __dead		__attribute__((__noreturn__))
#endif
#ifndef __pure
# define __pure		__attribute__((__const__))
#endif
#ifndef __packed
# define __packed	__attribute__((__packed__))
#endif
#ifndef __aligned
# define __aligned(x)	__attribute__((__aligned__(x)))
#endif
#ifndef __section
# define __section(x)	__attribute__((__section__(x)))
#endif
#ifndef __used
# define __used		__attribute__((__used__))
#endif
#ifndef __printflike
# define __printflike(f, a)	__attribute__((__format__(__printf__, f, a)))
#endif

#ifndef __RCSID
# define __RCSID(s)	static const char rcsid[] __unused = s
#endif
#ifndef __COPYRIGHT
# define __COPYRIGHT(s)	static const char copyright[] __unused = s
#endif
#ifndef __FBSDID
# define __FBSDID(s)	static const char rcsid[] __unused = s
#endif

#ifndef __IDSTRING
# define __IDSTRING(n, s)	static const char n[] __unused = s
#endif

#endif /* _DSIX_SYS_CDEFS_H */
