# MicroPython for DSIX

Pinned source + the two config variants and the single upstream patch used
to build MicroPython for the browser.  `upstream/micropython/` is not
tracked (it is in `.gitignore`, like the rest of `upstream/`); run

    node scripts/fetch-micropython.mjs

to clone MicroPython at the pinned tag, apply `mphal.patch` and install
`variants/dsix` (real wasm) and `variants/dsixjs` (Emscripten, WIP).

| | |
|---|---|
| version | MicroPython **v1.26.1** |
| upstream | `https://github.com/micropython/micropython.git` (tag `v1.26.1`) |
| patch | `mphal.patch` — one file, `ports/unix/unix_mphal.c` |
| artifact | `micropython-w`, 454 KB after `llvm-strip` |

## The patch

The unix port assumes a POSIX host with signals and termios.  In the
browser there is neither:

* `sigaction` does not exist in wasi-libc, and a wasm module cannot receive
  a signal anyway, so the SIGINT plumbing is compiled out.
* `mp_hal_stdio_mode_raw/orig` — the two calls the line editor makes around
  every `readline()` — become `dsix_tty_raw(1/0)`, one DSIX trap
  (`src/kernel/kernel.ts`, syscall 900), because wasi-libc has no
  `termios` and no `ioctl`.
* the blocking stdin read treats `EINTR` plus a pending interrupt as
  `CHAR_CTRL_C`, so a program stuck in `input()` raises `KeyboardInterrupt`
  instead of retrying a read that will never see the key.

Everything else is stock MicroPython.

## `variants/dsix` (wasi-sdk, `wasm32-wasip1`)

`mpconfigvariant.mk`:

* `--target=wasm32-wasip1 --sysroot=<wasi-sdk>`
* `-mllvm -wasm-enable-sjlj -fwasm-exceptions` and `-lsetjmp` — wasm has no
  assembly NLR, so MicroPython's exceptions are C setjmp, which wasi-libc
  only provides with the wasm exception proposal
* `LDFLAGS_ARCH=`/`STRIP=true`/`SIZE=true` on the make line: GNU binutils
  cannot read wasm

`mpconfigvariant.h`:

* ROM level EXTRA + the unix common variant (floats, big ints, `os`/`time`,
  REPL history)
* threads, socket, ssl, ffi, btree, bluetooth, jni, termios, select,
  `machine`, `os.system` off
* `MICROPY_NLR_SETJMP=1`
* a port root pointer for `readline_hist` (the unix port normally gets it
  from GNU readline)

`glue.c` fills the wasi-libc holes: `getcwd()` (returns `"/"` in wasi-libc,
which is also why relative paths used to resolve against the root),
`chdir()` and `realpath()` all ask the kernel instead.

## `variants/dsixjs` (Emscripten, wasm2js) — work in progress

Same feature switches plus `-sWASM=0 -sPURE_WASI=1 -sSUPPORT_LONGJMP=1` and
`MICROPY_USE_INTERNAL_PRINTF=0`.  It compiles and links; the runtime
asserts at startup, so it is opt-in (`--js`) and not installed by default.

## Build

    node scripts/build-micropython.mjs           # wasm
    node scripts/build-micropython.mjs --js      # + JavaScript (WIP)

Both are incremental: `make` runs in `ports/unix` with `VARIANT=dsix` /
`VARIANT=dsixjs`.  `npm run build` calls the wasm build as part of the
image when `upstream/micropython` exists.
