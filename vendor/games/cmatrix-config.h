/* config.h for cmatrix, resolved by hand for DSIX.
 *
 * Upstream generates this with autoconf (configure.ac).  Rather than drag
 * autotools into the build we state the answers that matter for
 * wasm32-wasip1: ncurses is there, termios/ioctl are the DSIX shims, and
 * the Linux-console features (consolechars/setfont font switching, TIOCSTI
 * key injection) are not -- they stay undefined and cmatrix skips those
 * paths instead of trying to exec a program that does not exist.
 */
#ifndef DSIX_CMATRIX_CONFIG_H
#define DSIX_CMATRIX_CONFIG_H

#define PACKAGE "cmatrix"
#define VERSION "2.0"

#define HAVE_NCURSES_H 1
#define HAVE_UNISTD_H 1
#define HAVE_SYS_IOCTL_H 1
#define HAVE_TERMIOS_H 1
#define HAVE_GETOPT_H 1

/* ncurses 6.4 has both */
#define HAVE_WRESIZE 1
#define HAVE_RESIZETERM 1

/* -C: use the terminal's default colours */
#define HAVE_USE_DEFAULT_COLORS 1
#define HAVE_USE_DEFAULT_COLOURS 1

#endif /* DSIX_CMATRIX_CONFIG_H */
