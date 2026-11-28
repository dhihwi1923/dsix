/* stdlib.h for DSIX.
 *
 * wasi-libc hides the temp-file helpers behind
 * `#ifdef __wasilibc_unmodified_upstream` ("WASI has no temp
 * directories").  DSIX does have /tmp, and nano needs mkstemp() to edit
 * a file in place, so the declarations come back and dsix_tmp.c
 * implements them on top of open(O_CREAT|O_EXCL).
 */
#ifndef _DSIX_STDLIB_H
#define _DSIX_STDLIB_H

#include_next <stdlib.h>

#ifdef __cplusplus
extern "C" {
#endif

int mkstemp(char *);
int mkostemp(char *, int);
int mkstemps(char *, int);
char *mkdtemp(char *);

#ifdef __cplusplus
}
#endif

#endif /* _DSIX_STDLIB_H */
