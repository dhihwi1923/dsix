// DSIX (WASI) variant: a Python runtime inside the browser kernel.

#define MICROPY_CONFIG_ROM_LEVEL (MICROPY_CONFIG_ROM_LEVEL_EXTRA_FEATURES)

// The unix defaults: floats, big ints, os/time/random, REPL history.
#include "../mpconfigvariant_common.h"

// ---------------------------------------------------------------- DSIX
// No threads: wasm without shared memory has no pthreads.
#define MICROPY_PY_THREAD (0)
#define MICROPY_PY_THREAD_GIL (0)

// Not available in wasi-libc / not wanted in a browser sandbox.
#define MICROPY_PY_FFI (0)
#define MICROPY_PY_SOCKET (0)
#define MICROPY_PY_SSL (0)
#define MICROPY_PY_BTREE (0)
#define MICROPY_PY_BLUETOOTH (0)
#define MICROPY_PY_JNI (0)
#define MICROPY_PY_TERMIOS (0)
#define MICROPY_PY_SELECT (0)
#define MICROPY_PY_OS_DUPTERM (0)

// /dev/mem does not exist here.
#undef MICROPY_PY_MACHINE
#define MICROPY_PY_MACHINE (0)

// os.system() would need fork(2).
#undef MICROPY_PY_OS_SYSTEM
#define MICROPY_PY_OS_SYSTEM (0)

// No assembly NLR for wasm: setjmp/longjmp are lowered to wasm exceptions.
#define MICROPY_NLR_SETJMP (1)

// ---------------------------------------------------------------- DSIX
// ^C cannot be a signal here: a wasm module has no signal delivery.  The
// kernel keeps the interrupt pending until the program asks for it, and
// the VM loop asks every few tens of thousands of jumps -- cheap enough
// (one syscall measures in microseconds) and it makes a runaway loop
// interruptible.
#if defined(__wasi__)
__attribute__((import_module("env"), import_name("dsix_interrupt")))
int dsix_interrupt(void);

static inline int mp_dsix_poll_interrupt(void) {
    static int countdown = 0;
    if (--countdown > 0)
        return 0;
    countdown = 65536;
    return dsix_interrupt();
}

// an `if` statement, not do/while: the call site has no semicolon
#define MICROPY_VM_HOOK_LOOP \
    if (mp_dsix_poll_interrupt() != 0) { \
        mp_sched_keyboard_interrupt(); \
    }
#endif

#define MICROPY_PY_SYS_PLATFORM "dsix"
// the first line of the REPL; the default would print the compiler
#define MICROPY_BANNER_MACHINE "wasm32 (dsix)"
#define MICROPY_PY_SYS_PATH_DEFAULT ".:~/.micropython/lib:/usr/lib/micropython"

// shared/readline keeps its history in a port root pointer; the unix port
// does not define one because it normally uses GNU readline.
#define MICROPY_PORT_ROOT_POINTERS \
    const char *readline_hist[MICROPY_READLINE_HISTORY_SIZE];
