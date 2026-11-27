// DSIX (WASI) variant: a Python runtime inside the browser kernel.

#define MICROPY_CONFIG_ROM_LEVEL (MICROPY_CONFIG_ROM_LEVEL_EXTRA_FEATURES)

// NLR via setjmp: no assembly nlr for wasm.
#define MICROPY_NLR_SETJMP (1)

#define MICROPY_PY_SYS_PLATFORM "dsix"
#define MICROPY_PY_SYS_PATH_DEFAULT ".:~/.micropython/lib:/usr/lib/micropython"

// Emscripten ships a working printf.
#define MICROPY_USE_INTERNAL_PRINTF (0)

// shared/readline keeps its history in a port root pointer; the unix port
// does not define one because it normally uses GNU readline.
#define MICROPY_PORT_ROOT_POINTERS \
    const char *readline_hist[8];
