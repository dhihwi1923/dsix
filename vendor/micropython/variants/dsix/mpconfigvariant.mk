# DSIX (WASI) variant of the unix port.
#
#   make -C ports/unix VARIANT=dsix
#
# Produces a wasm32-wasip1 command module whose imports are served by the
# DSIX host layer (src/runtime/wasm-host.js).

WASI ?= /home/server/dsh-workspace/toolchain/wasi-sdk-34.0-x86_64-linux
SYSROOT := $(WASI)/share/wasi-sysroot

CC = $(WASI)/bin/clang
LD = $(WASI)/bin/clang
AR = $(WASI)/bin/llvm-ar

FROZEN_MANIFEST ?=

# Feature switches the unix Makefile looks at.
MICROPY_PY_THREAD = 0
MICROPY_PY_FFI = 0
MICROPY_PY_SOCKET = 0
MICROPY_PY_SSL = 0
MICROPY_PY_TERMIOS = 0
MICROPY_PY_JNI = 0
MICROPY_PY_BLUETOOTH = 0
MICROPY_PY_BTREE = 0
MICROPY_USE_READLINE = 1

CFLAGS_EXTRA += --target=wasm32-wasip1 --sysroot=$(SYSROOT)
CFLAGS_EXTRA += -mllvm -wasm-enable-sjlj -fwasm-exceptions
CFLAGS_EXTRA += -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_MMAN -D_WASI_EMULATED_PROCESS_CLOCKS
CFLAGS_EXTRA += -Wno-error

LDFLAGS_EXTRA += --target=wasm32-wasip1 --sysroot=$(SYSROOT)
LDFLAGS_EXTRA += -mllvm -wasm-enable-sjlj -fwasm-exceptions
LDFLAGS_EXTRA += -lwasi-emulated-signal -lwasi-emulated-mman -lwasi-emulated-process-clocks
LDFLAGS_EXTRA += -Wl,--export-memory -Wl,--export=_start -Wl,--gc-sections
LDFLAGS_EXTRA += -lsetjmp

# Nothing to link against libpthread / libdl in wasi-libc.
LIBPTHREAD =
LIBS = -lm
