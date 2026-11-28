# MicroPython on DSIX

`python`, `mpy` and `micropython` are MicroPython 1.26.1 compiled to
WebAssembly.  It is a real interpreter — the same C code the ESP32 and
the Unix port run — with the kernel's filesystem and terminal behind it.

```
$ python -c "print(1/2, 2**100)"
0.5 1267650600228229401496703205376
$ python
MicroPython v1.26.1 on 2026-11-28; wasm32 (dsix)
>>> [i*i for i in range(5)]
[0, 1, 4, 9, 16]
```

## What is where

| path | what |
|---|---|
| `vendor/micropython/` | the pinned version: one patch, two build variants |
| `upstream/micropython/` | the checkout (untracked; `scripts/fetch-micropython.mjs`) |
| `scripts/fetch-micropython.mjs` | clone tag `v1.26.1` through the mirror, apply the patch, install the variants |
| `scripts/build-micropython.mjs` | build, strip, wrap, install into `dist/fs/usr/bin` |
| `src/runtime/wasm-host.js` | the WASI host that MicroPython runs on |
| `test/micropython.mjs` | 19 browser checks |

`npm run build` runs the MicroPython build too when `upstream/micropython`
exists; without it the rest of the image still builds.

## Build

```sh
node scripts/fetch-micropython.mjs     # once
node scripts/build-micropython.mjs     # both names
node scripts/build-micropython.mjs --wasm   # only the wasm build
node scripts/build-micropython.mjs --js     # only the (WIP) JavaScript build
```

The wasm artifact is **454 KB** after `llvm-strip` (was 2 MB with debug
info).  It is installed as `micropython-w`, and `micropython`, `python`
and `mpy` are **copies** of the same file.  Wrappers would be smaller, but
this dash cannot `exec` a wasm program, so a wrapper would be a second
process in the foreground group and `^C` would kill it instead of reaching
the interpreter.

## The port

`ports/unix` with a variant, not a new port.  That buys the whole unix
layer (file I/O, `os`, `time`, `sys.argv`, the REPL) for one patch and two
config files.

`variants/dsix/mpconfigvariant.mk` (wasi-sdk):

```make
CC = $(WASI)/bin/clang
CFLAGS_EXTRA  += --target=wasm32-wasip1 --sysroot=$(SYSROOT)
CFLAGS_EXTRA  += -mllvm -wasm-enable-sjlj -fwasm-exceptions
LDFLAGS_EXTRA += -lsetjmp -Wl,--export-memory
```

`mphal.patch` touches `ports/unix/unix_mphal.c` only:

* `sigaction` does not exist in wasi-libc and wasm cannot take a signal,
  so the SIGINT plumbing is compiled out.
* `mp_hal_stdio_mode_raw/orig` — the calls the line editor makes around
  every `readline()` — become `dsix_tty_raw(1/0)`, one DSIX trap
  (`src/kernel/kernel.ts`, syscall 900), because wasi-libc has no
  `termios`/`ioctl`.

That is the whole port.  Everything else is upstream.

### setjmp, and why it is the interesting part

MicroPython's exceptions and its whole control flow are built on
`nlr_push`/`nlr_raise`; on wasm there is no assembly NLR, so it has to be
C `setjmp`/`longjmp`.  wasi-libc's `setjmp.h` refuses to compile without
the WebAssembly exception proposal:

```
error: Setjmp/longjmp support requires Exception handling support...
```

Build with `-mllvm -wasm-enable-sjlj -fwasm-exceptions` and link
`-lsetjmp` (the sysroot has it, exporting `__wasm_setjmp` /
`__wasm_longjmp`), and it works: recursion, `try/except`, tracebacks,
`raise SystemExit(3)`.

### wasi-libc gaps, filled in `variants/dsix/glue.c`

| missing | what DSIX does |
|---|---|
| `getcwd()` returns `"/"`, `chdir()` fails | ask the kernel (traps 183 and 12) |
| `realpath()` fails | resolve relative names against the real cwd |
| `printf` in `shared/libc/printf.c` | `MICROPY_USE_INTERNAL_PRINTF=0`… only for Emscripten |
| no pthreads | `MICROPY_PY_THREAD=0` |
| no termios, socket, ssl, ffi, select | the modules are compiled out |

The getcwd override is what makes relative paths work at all: wasi-libc
turns `open("x.py")` into an absolute path using `getcwd()` before it
matches the preopen.

## Running it

| | |
|---|---|
| `python -c "..."` | one-liner |
| `python script.py` | runs a file; `sys.path[0]` is the script's directory |
| `python` | REPL: line editing, history, `^C` interrupts, `^D` exits |
| `python -i script.py` | run, then stay in the REPL |
| `... \| wc -l`, `> file`, `< file` | ordinary shell plumbing |

The REPL puts the terminal in raw mode through trap 900 and puts it back
when it returns; the kernel also restores the line discipline if the
process dies in raw mode, so a crash cannot leave the shell without echo.

### `^C`

A wasm module cannot receive a signal, so `^C` is not delivered — it is
*held*.  The path is:

1. the tty is cooked while a program executes, so the kernel sees `^C` and
   signals the foreground group as usual; for a wasm task it also sets
   `pendingSigint` on the process;
2. MicroPython's VM loop runs `MICROPY_VM_HOOK_LOOP` on every branch, and
   the port's hook asks the kernel (`dsix_interrupt`, trap 901) every 65536
   jumps — about 7000 times a second, one syscall measures in microseconds;
3. if the answer is "yes", `mp_sched_keyboard_interrupt()` raises
   `KeyboardInterrupt` at the next bytecode, exactly like a bare-metal port.

Telling the kernel "I took it" (the trap clears the flag) is what suppresses
the 300–400 ms fallback that kills processes ignoring `SIGINT` — the same
fallback that keeps `^C` working for ordinary C tools.  A blocked
`input()`/`readline()` is interrupted the same way: the kernel interrupts
the pending read, the read wrapper in `unix_mphal.c` turns `EINTR` plus a
pending interrupt into `CHAR_CTRL_C`, and `input()` raises.

```
>>> while 1: pass
...
^C
Traceback (most recent call last):
  File "<stdin>", line 1, in <module>
KeyboardInterrupt:
>>>
```

The process survives (`ps` shows it still running), the shell is untouched,
and a script killed this way exits with a traceback.

### Limits
* **`os.getcwd()` returns `""`.**  MicroPython's `vfs_posix` treats the
  directory it was started in as `/` and strips that prefix.  `os.chdir()`
  and relative opens do work; only the string is odd.
* **No `select`, `socket`, `ssl`, `threading`, `ffi`.**  WASI has none of
  them.
* **`^C` is polled, not asynchronous**: a single bytecode that runs for
  longer than a few milliseconds without a branch (`sum(range(10**8))`)
  cannot be interrupted until it reaches one.
* **The sandbox build (no `SharedArrayBuffer`) cannot run it.**  Same
  restriction as every other C/wasm tool.

## The JavaScript build (work in progress)

`--js` compiles the same source with Emscripten
(`-sWASM=0 -sPURE_WASI=1 -sSUPPORT_LONGJMP=1`) and installs
`micropython-js`.  It compiles and links, and the module starts, but
Emscripten's runtime aborts with an assertion before `main`.  It is
opt-in for that reason and is not part of the image.

The reason it is not just "wasm2js of the wasi binary": binaryen's
`wasm2js` cannot translate the exception instructions setjmp needs, so
Emscripten (which lowers longjmp to JS) is the only route, and Emscripten
brings its own libc and syscall layer, which does not match the WASI host.

## Reproduce the spike numbers

```sh
node scripts/fetch-micropython.mjs
make -C upstream/micropython/ports/unix VARIANT=dsix -j8 \
     LDFLAGS_ARCH= STRIP=true SIZE=true
node -e "console.log(require('fs').statSync(
  'upstream/micropython/ports/unix/build-dsix/micropython').size)"
```
