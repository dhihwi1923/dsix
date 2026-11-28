/* sys/ioctl.h for DSIX.
 *
 * Same story as termios.h: wasi-libc's version exposes only FIONREAD and
 * FIONBIO under WASI, so TIOCGWINSZ (the one request a curses program
 * cannot live without) does not exist.  We add the console requests and
 * implement them in dsix_termios.c on top of the DSIX traps.
 */
#ifndef _DSIX_SYS_IOCTL_H
#define _DSIX_SYS_IOCTL_H

#include <termios.h>

#ifdef __cplusplus
extern "C" {
#endif

struct winsize {
	unsigned short ws_row;
	unsigned short ws_col;
	unsigned short ws_xpixel;
	unsigned short ws_ypixel;
};

/* Linux console/tty numbers; the kernel side reads them from here. */
#define TCGETS     0x5401
#define TCSETS     0x5402
#define TCSETSW    0x5403
#define TCSETSF    0x5404
#define TIOCGPGRP  0x540f
#define TIOCSPGRP  0x5410
#define TIOCGWINSZ 0x5413
#define TIOCSWINSZ 0x5414
#define FIONREAD   0x541b
#define FIONBIO    0x5421

int ioctl(int, int, ...);

#ifdef __cplusplus
}
#endif

#endif
