// py/emitglue.c defines mp_verbose_flag, but that file is only compiled
// when a native code emitter is enabled.  wasm has none, so define the
// symbol here.  No MicroPython headers: the qstr extraction pass compiles
// this file with a config that would otherwise trip an #error in misc.h.
#include <stdint.h>

uintptr_t mp_verbose_flag = 0;
