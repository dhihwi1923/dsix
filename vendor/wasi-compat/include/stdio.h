/* stdio.h for DSIX.
 *
 * wasi-libc drops P_tmpdir along with the rest of the temp-directory
 * support, but /tmp exists here and nano puts its scratch file there.
 */
#ifndef _DSIX_STDIO_H
#define _DSIX_STDIO_H

#include_next <stdio.h>

#ifndef P_tmpdir
#define P_tmpdir "/tmp"
#endif

#endif /* _DSIX_STDIO_H */
