/* sys/ttydefaults.h for DSIX.
 *
 * The BSD control-character table.  Programs written on BSD get CTRL(),
 * the C* character macros and the default tty settings from here (via
 * <sys/param.h>).
 */
#ifndef _DSIX_SYS_TTYDEFAULTS_H
#define _DSIX_SYS_TTYDEFAULTS_H

#define CTRL(c)		((c) & 0x1f)

#define CINTR		CTRL('c')
#define CQUIT		CTRL('\\')
#define CERASE		0x7f
#define CKILL		CTRL('u')
#define CEOF		CTRL('d')
#define CEOL		0
#define CEOL2		CTRL('e')
#define CSTATUS		CTRL('t')
#define CFLUSH		CTRL('o')
#define CWERASE		CTRL('w')
#define CLNEXT		CTRL('v')
#define CDSUSP		CTRL('y')
#define CSTART		CTRL('q')
#define CSTOP		CTRL('s')
#define CSUSP		CTRL('z')
#define CDEL		0x7f
#define CBRK		0
#define CESC		CTRL('[')
#define CINTR2		0

#ifndef TTYDEF_IFLAG
#define TTYDEF_IFLAG	(0)
#endif
#ifndef TTYDEF_OFLAG
#define TTYDEF_OFLAG	(0)
#endif
#ifndef TTYDEF_LFLAG
#define TTYDEF_LFLAG	(0)
#endif
#ifndef TTYDEF_CFLAG
#define TTYDEF_CFLAG	(0)
#endif

#endif /* _DSIX_SYS_TTYDEFAULTS_H */
