/* err.h for DSIX.
 *
 * The err(3)/warn(3) family is BSD heritage; wasi-libc has no <err.h>.
 * bsd-games uses it everywhere, so provide the header and let
 * dsix_bsd.c implement it.
 */
#ifndef _DSIX_ERR_H
#define _DSIX_ERR_H

#include <stdarg.h>

#ifdef __cplusplus
extern "C" {
#endif

void err(int eval, const char *fmt, ...) __attribute__((__noreturn__));
void errx(int eval, const char *fmt, ...) __attribute__((__noreturn__));
void warn(const char *fmt, ...);
void warnx(const char *fmt, ...);
void verr(int eval, const char *fmt, va_list args) __attribute__((__noreturn__));
void verrx(int eval, const char *fmt, va_list args) __attribute__((__noreturn__));
void vwarn(const char *fmt, va_list args);
void vwarnx(const char *fmt, va_list args);

#ifdef __cplusplus
}
#endif

#endif /* _DSIX_ERR_H */
