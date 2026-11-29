// Browser terminal front-end for the Browsix kernel.
//
// Responsibility split:
//   - the kernel owns the tty device (line discipline, echo, ^C, EOF)
//   - this file only moves bytes: keyboard -> kernel.input(),
//     kernel tty writes -> xterm, and window resize -> kernel
//
// That keeps `isatty(0)` true inside processes, which is what makes
// dash start in interactive mode.

'use strict';

(function () {
  const statusEl = document.getElementById('status');
  const titleEl = document.getElementById('title');
  const termEl = document.getElementById('term');

  // A small window must still fit the full-screen programs: at 14px an
  // 800x600 browser gives the terminal 70x22, and tetris refuses to start
  // below 40x23 (it prints "the screen is too small" and exits, after
  // which the arrow keys go to the shell -- which looks like "the game
  // ignores the keyboard").
  const COMPACT = function () {
    return window.innerWidth < 900 || window.innerHeight < 640;
  };
  const term = new Terminal({
    cursorBlink: true,
    fontSize: COMPACT() ? 12 : 14,
    fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    theme: {
      background: '#171a1b',
      foreground: '#d8dee9',
      cursor: '#7ec699',
      selectionBackground: '#3b4a52',
      black: '#2b3236', red: '#d9646c', green: '#7ec699',
      yellow: '#e5c07b', blue: '#6fa8dc', magenta: '#c39ac9',
      cyan: '#63c8c8', white: '#d8dee9',
      brightBlack: '#5c6a70', brightRed: '#f28b92', brightGreen: '#a3e2b6',
      brightYellow: '#f0d29b', brightBlue: '#9dc4e8', brightMagenta: '#dbb8e0',
      brightCyan: '#8fdede', brightWhite: '#ffffff',
    },
    allowProposedApi: true,
    scrollback: 5000,
    convertEol: false,
  });
  window.__term = term;
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(termEl);
  fit.fit();

  // --- serial console tab ------------------------------------------------
  //
  // A second, read-only terminal fed by the kernel's log ring, the way a
  // serial console shows dmesg.  The tab bar switches between the two;
  // only the console that is on screen gets fitted (a hidden xterm has
  // no size to fit to).
  const tabsEl = document.getElementById('tabs');
  const serialEl = document.getElementById('term-serial');
  const serialTerm = new Terminal({
    cursorBlink: false,
    disableStdin: true,
    fontSize: COMPACT() ? 11 : 13,
    fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    theme: {
      background: '#14181a',
      foreground: '#9fb0b8',
      black: '#20262a', red: '#d9646c', green: '#8fcf9f',
      yellow: '#d9c07b', blue: '#7ba7c9', magenta: '#b394b9',
      cyan: '#6fb0b0', white: '#9fb0b8',
      brightBlack: '#5c6a70', brightRed: '#f28b92', brightGreen: '#a3e2b6',
      brightYellow: '#f0d29b', brightBlue: '#9dc4e8', brightMagenta: '#dbb8e0',
      brightCyan: '#8fdede', brightWhite: '#ffffff',
    },
    scrollback: 2000,
    convertEol: false,
  });
  window.__serialTerm = serialTerm;
  const serialFit = new FitAddon.FitAddon();
  serialTerm.loadAddon(serialFit);
  serialTerm.open(serialEl);

  // --- virtual consoles ---------------------------------------------------
  //
  // Every tab except "serial" is one virtual console in the kernel: its own
  // tty, its own shell, its own job control.  Console 0 lives in #term (so
  // window.__term keeps working for tests); extra ones get their own xterm
  // in #term-more, created on demand.
  const moreEl = document.getElementById('term-more');
  const tabListEl = document.getElementById('tab-list');
  const addBtn = document.getElementById('tab-add');
  const panes = new Map();          // console id -> {term, fit, el}
  let activeTab = 'c0';
  let activeConsole = 0;

  // The console tabs are implemented all the way down (kernel + UI) but
  // hidden for now: the bar only shows the serial log and console 0.
  // Flip this to true, or add ?consoles=1 to the URL, to bring them back.
  let consolesEnabled = false;
  try {
    consolesEnabled = new URLSearchParams(location.search).get('consoles') === '1';
  } catch (e) {}
  // drop the tab strip before the first paint, not after the shell
  // starts (30px of layout jumping under the cursor reads as a glitch)
  (function () {
    const mainEl = document.getElementById('main');
    if (mainEl && !consolesEnabled) mainEl.classList.add('notabs');
  })();

  function paneOf(id) {
    if (id === 0) return { term: term, fit: fit, el: termEl };
    return panes.get(id) || null;
  }
  function termOf(id) {
    const p = paneOf(id);
    return p ? p.term : null;
  }

  function createPane(id) {
    if (id === 0 || panes.has(id)) return paneOf(id);
    const el = document.createElement('div');
    el.className = 'pane';
    moreEl.appendChild(el);
    const t = new Terminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
      theme: {
        background: '#171a1b', foreground: '#d8dee9', cursor: '#7ec699',
        selectionBackground: '#3b4a52',
        black: '#2b3236', red: '#d9646c', green: '#7ec699',
        yellow: '#e5c07b', blue: '#6fa8dc', magenta: '#c39ac9',
        cyan: '#63c8c8', white: '#d8dee9',
        brightBlack: '#5c6a70', brightRed: '#f28b92', brightGreen: '#a3e2b6',
        brightYellow: '#f0d29b', brightBlue: '#9dc4e8', brightMagenta: '#dbb8e0',
        brightCyan: '#8fdede', brightWhite: '#ffffff',
      },
      allowProposedApi: true,
      scrollback: 5000,
      convertEol: false,
    });
    const f = new FitAddon.FitAddon();
    t.loadAddon(f);
    t.open(el);
    t.onData(function (data) {
      if (imeSuppress && data === imeSuppress.text && Date.now() < imeSuppress.until)
        return;
      if (kernel) kernel.inputConsole(id, data);
    });
    t.onResize(function (size) {
      if (kernel) kernel.resizeConsole(id, size.cols, size.rows);
    });
    t.onSelectionChange ? null : null;
    wireIme(t, function (data) { if (kernel) kernel.inputConsole(id, data); });
    const pane = { term: t, fit: f, el: el };
    panes.set(id, pane);
    return pane;
  }

  function tabName(id) { return 'tty' + (id + 1); }

  function consoleIds() {
    const out = [];
    if (!kernel || !kernel.consoles) return [0];
    for (let i = 0; i < kernel.consoles.length; i++) {
      const c = kernel.consoles[i];
      if (c && !c.dead) out.push(i);
    }
    return out.length ? out : [0];
  }

  function renderTabs() {
    if (!tabListEl) return;
    tabListEl.innerHTML = '';
    consoleIds().forEach(function (id) {
      const b = document.createElement('button');
      b.className = 'tab' + (activeTab === 'c' + id ? ' active' : '');
      b.setAttribute('data-tab', 'c' + id);
      b.title = '虚拟终端 /dev/' + tabName(id);
      const dot = document.createElement('span');
      dot.className = 'dot2';
      b.appendChild(dot);
      b.appendChild(document.createTextNode(tabName(id)));
      if (id > 0 && consolesEnabled) {
        const x = document.createElement('span');
        x.className = 'close';
        x.setAttribute('data-close', String(id));
        x.textContent = '×';
        b.appendChild(x);
      }
      tabListEl.appendChild(b);
    });
    // the serial tab is static markup; keep its active state in sync
    const serialTab = tabsEl && tabsEl.querySelector('[data-tab="serial"]');
    if (serialTab) serialTab.classList.toggle('active', activeTab === 'serial');
    const serialTool = document.getElementById('btn-serial');
    if (serialTool) serialTool.classList.toggle('active', activeTab === 'serial');
    if (addBtn) addBtn.style.display = (consolesEnabled && kernel) ? '' : 'none';
    // one console and no ?consoles=1: nothing to switch between, and a
    // 30px strip holding a single label is in the way -- the serial log
    // is on the toolbar instead
    const mainEl = document.getElementById('main');
    if (mainEl) mainEl.classList.toggle('notabs', !consolesEnabled);
  }

  function showTab(name) {
    activeTab = name;
    const serial = (name === 'serial');
    serialEl.classList.toggle('show', serial);
    const id = serial ? -1 : parseInt(String(name).slice(1), 10);
    termEl.style.display = (!serial && id === 0) ? '' : 'none';
    panes.forEach(function (p, pid) {
      p.el.style.display = (!serial && pid === id) ? 'block' : 'none';
    });
    if (serial) {
      serialFit.fit();
    } else {
      activeConsole = id;
      const pane = paneOf(id);
      if (pane) {
        try { pane.fit.fit(); } catch (e) {}
        try { pane.term.focus(); } catch (e) {}
        if (kernel) kernel.resizeConsole(id, pane.term.cols, pane.term.rows);
      }
    }
    renderTabs();
  }

  // Serial log without the tab strip (the default single-console build)
  const serialToolBtn = document.getElementById('btn-serial');
  if (serialToolBtn) {
    serialToolBtn.addEventListener('click', function () {
      if (!kernel) return;
      showTab(activeTab === 'serial' ? 'c0' : 'serial');
    });
  }

  function newConsole() {
    if (!kernel || !consolesEnabled) return;
    const id = kernel.createConsole(term.rows, term.cols);
    createPane(id);
    startSession(id);
    showTab('c' + id);
  }

  function closeConsole(id) {
    if (!kernel || id <= 0) return;
    kernel.closeConsole(id);
    const pane = panes.get(id);
    if (pane) {
      try { pane.term.dispose(); } catch (e) {}
      if (pane.el.parentNode) pane.el.parentNode.removeChild(pane.el);
      panes.delete(id);
    }
    if (activeConsole === id) showTab('c0');
    else renderTabs();
  }

  if (tabsEl)
    tabsEl.addEventListener('click', function (e) {
      if (e.target && e.target.getAttribute && e.target.getAttribute('data-close')) {
        e.stopPropagation();
        closeConsole(parseInt(e.target.getAttribute('data-close'), 10));
        return;
      }
      let el = e.target;
      while (el && el !== tabsEl && !el.getAttribute('data-tab')) el = el.parentNode;
      if (el && el !== tabsEl) showTab(el.getAttribute('data-tab'));
    });
  if (addBtn) addBtn.addEventListener('click', function () { newConsole(); });
  window.addEventListener('keydown', function (e) {
    if (e.ctrlKey && e.shiftKey && (e.key === 'T' || e.key === 't')) {
      e.preventDefault();
      newConsole();
    }
  });

  function setStatus(cls, title) {
    statusEl.className = 'dot' + (cls ? ' ' + cls : '');
    titleEl.textContent = title;
  }

  let kernel = null;
  let autoUser = null;
  let shellPid = 0;
  // keystrokes typed before the shell prints its prompt are queued,
  // otherwise they race with the prompt and interleave badly
  let inputReady = false;
  let pendingInput = '';

  wireUploads();

  // what this page can actually do (TOY runs us without COOP/COEP)
  const caps = {
    sab: typeof SharedArrayBuffer !== 'undefined',
    isolated: (() => { try { return self.crossOriginIsolated === true; } catch (e) { return false; } })(),
    storage: (() => { try { localStorage.setItem('browsix.probe', '1'); localStorage.removeItem('browsix.probe'); return true; } catch (e) { return false; } })(),
    sw: (() => { try { return 'serviceWorker' in navigator; } catch (e) { return false; } })(),
  };
  window.__browsixCaps = caps;

  // landing page: shown unless the URL asks to skip it (tests use ?user=)
  (function wireLanding() {
    const landing = document.getElementById('landing');
    if (!landing) return;
    const params = new URLSearchParams(location.search);
    const NEVER_KEY = 'browsix.landing.skip';
    // ?landing=1 forces the page back and forgets the "don't show again" choice
    const forced = params.get('landing') === '1' || location.hash === '#landing';
    let remembered = false;
    try {
      if (forced) localStorage.removeItem(NEVER_KEY);
      else remembered = localStorage.getItem(NEVER_KEY) === '1';
    } catch (e) {}
    const skip = !forced && (params.has('user') || params.get('skip') === '1' || location.hash === '#terminal' || remembered);
    // the sandbox build ships no /pkg/ directory: don't offer a dead link
    if (!caps.sab) {
      const pkgLine = document.getElementById('pkg-line');
      if (pkgLine) pkgLine.style.display = 'none';
    }
    const capsLine = document.getElementById('landing-caps');
    if (capsLine) {
      if (!caps.sab) {
        capsLine.className = 'caps warn';
        capsLine.textContent = '沙箱模式：没有 SharedArrayBuffer，C/wasm 程序不可用；JavaScript 工具与 shell 正常。';
      } else {
        capsLine.textContent = '完整模式：SharedArrayBuffer 可用。';
      }
    }
    const enter = document.getElementById('enter');
    const never = document.getElementById('landing-never');
    function go() {
      if (never && never.checked) {
        try { localStorage.setItem(NEVER_KEY, '1'); } catch (e) {}
      }
      landing.classList.add('hide');
      setTimeout(() => { landing.style.display = 'none'; }, 260);
      try { term.focus(); } catch (e) {}
      try { term.refresh(0, term.rows - 1); } catch (e) {}
    }
    if (enter) enter.addEventListener('click', go);
    if (never) {
      // clicking the label must not also trigger the Enter shortcut below
      never.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      });
    }
    // way back in without editing the URL (the hint is gone once it is hidden)
    const about = document.getElementById('btn-about');
    if (about) {
      about.addEventListener('click', function () {
        try { localStorage.removeItem(NEVER_KEY); } catch (e) {}
        if (never) never.checked = false;
        landing.style.display = 'flex';
        landing.classList.remove('hide');
        setTimeout(function () {
          if (never) never.focus();
        }, 60);
      });
    }
    document.addEventListener('keydown', function (e) {
      // only Enter: swallowing Space would break typing once the terminal
      // is behind the landing
      if (landing.style.display !== 'none' && e.key === 'Enter' && !(e.target && e.target.id === 'landing-never')) {
        e.preventDefault();
        go();
      }
    });
    if (skip) landing.style.display = 'none';
  })();

  function boot() {
    setStatus('', '正在装载文件系统…');
    // One packed image (./fs.data) instead of ~150 XHRs: the upload has no
    // extensionless files and it works under any sub-path (./toy/<slug>/).
    const bootFn = window.BootZip || function (u, cb, args) {
      window.Boot('XmlHttpRequest', ['index.json', 'fs', true], cb, args);
    };
    const bootArgs = {
      readOnly: false,
      onProgress: (loaded, total) => {
        if (!total) return;
        const pct = Math.round(loaded * 100 / total);
        setStatus('', '正在装载系统镜像 ' + pct + '%');
      },
    };
    // The image URL has to survive being served from a sub-path: a preview
    // proxy, or a GitHub Pages project site at /dsix/.  "./fs.data" is
    // resolved against the document, which is only right when the page is
    // the directory index; otherwise fall back to the directory the script
    // itself came from and finally the site root.
    const candidates = (function () {
      const out = ['./fs.data'];
      try {
        const scripts = Array.prototype.slice.call(document.getElementsByTagName('script'));
        const mine = scripts.filter(function (x) { return /terminal\.js/.test(x.src || ''); })[0];
        if (mine && mine.src) out.push(new URL('fs.data', mine.src).href);
      } catch (e) {}
      try {
        const dir = location.pathname.replace(/[^/]*$/, '');
        out.push(dir + 'fs.data');
      } catch (e) {}
      try { out.push(location.origin + '/fs.data'); } catch (e) {}
      return out.filter(function (v, i, a) { return v && a.indexOf(v) === i; });
    })();

    function startKernel(k) {
      kernel = k;
      window.kernel = k;
      k.caps = caps;
      // the shell runs in a worker and cannot see page globals, so publish
      // the capabilities as a file
      try {
        k.fs.writeFile('/etc/dsix-caps', JSON.stringify(caps), function () {});
      } catch (e) {}
      if (!caps.sab) {
        term.write('\r\n\x1b[33m[沙箱模式]\x1b[0m 本页没有 SharedArrayBuffer（缺少 COOP/COEP 头）：\r\n' +
          '  JavaScript 程序、shell、管道、编辑器都可用；\r\n' +
          '  用 C/wasm 编译的程序需要「完整体验」站点。\r\n');
      }
      setStatus('', '正在恢复上次的文件…');
      // replay the snapshot before the shell starts, so `ls` already shows it
      k.restorePersist(function () {
        setStatus('on', '就绪 — 浏览器内的 POSIX 环境');
        // console 0: input and resize are wired once, for the life of the
        // page; extra consoles wire their own in createPane()
        term.onData(function (data) {
          if (imeSuppress && data === imeSuppress.text && Date.now() < imeSuppress.until)
            return;                        // we already forwarded this composition
          sendInput(data);
        });
        term.onResize(function (size) {
          if (kernel) kernel.resizeTerminal(size.cols, size.rows);
        });
        // ?user=NAME logs in without the prompt, for automation and for
        // every later session (login restarts after a shell dies)
        try { autoUser = new URLSearchParams(location.search).get('user'); } catch (e) {}
        startSession(0);
        showTab('c0');
        // a small window gets the whole screen for the terminal
        window.addEventListener('resize', function () {
          const want = COMPACT() ? 12 : 14;
          if (term.options.fontSize !== want) {
            term.options.fontSize = want;
            serialTerm.options.fontSize = COMPACT() ? 11 : 13;
            syncTerminalSize();
          }
        });
        // the tree is useful on a wide screen and in the way on a phone --
        // and on a small one it costs a third of the columns
        let wantTree = window.innerWidth >= 1000 && window.innerHeight >= 620;
        try {
          const saved = localStorage.getItem('browsix.treeOpen');
          if (saved !== null) wantTree = saved !== '0';
        } catch (e) {}
        setTreeVisible(wantTree);
        wireKeyboardDiag(term, function () { return kernel; });
      });
    }

    // try each candidate in turn; the last one failing means the page was
    // deployed without the image next to it
    function attempt(i) {
      if (i >= candidates.length) {
        const msg = '启动失败：找不到 fs.data（试过 ' + candidates.join('、') + '）';
        setStatus('err', msg);
        term.write('\r\n\x1b[31m' + msg + '\x1b[0m\r\n');
        return;
      }
      if (i > 0) setStatus('', '正在换一个地址装载镜像…');
      bootFn(candidates[i], function (err, k) {
        if (err) {
          console.warn('fs.data: ' + candidates[i] + ' failed (' + err + ')');
          attempt(i + 1);
          return;
        }
        startKernel(k);
      }, bootArgs);
    }
    attempt(0);
  }

  // -------------------------------------------------- keyboard diagnosis
  //
  // When a full-screen program "does not respond to the keyboard", the keys
  // can be lost at four different places.  `?diag=1` shows a counter for
  // each of them; `?input=watch|data|tty|timer` enables one hook at a time
  // without the overlay, which is how the guilty one gets identified when
  // the problem only shows up on somebody else's browser.
  //
  //   watch  a capture-phase keydown listener (and a synthesized fallback
  //          for keys xterm never turns into data)
  //   data   a second term.onData subscriber
  //   tty    a wrapper around Tty.input
  //   timer  a 250 ms interval that polls the tty state
  function wireKeyboardDiag(term, getKernel) {
    let params = null;
    try { params = new URLSearchParams(location.search); } catch (e) { return; }
    const overlayOn = params.get('diag') === '1';
    const pick = (params.get('input') || '').split(',');
    const hasInputParam = params.has('input');
    // The watchdog is on by default: xterm's onData is the only path that
    // turns keys into bytes, and on some setups (IME, a browser that never
    // sends the textarea's input event) it simply does not fire.  The other
    // three hooks stay behind ?input=... so they can be isolated.
    const parts = {
      watch: overlayOn || !hasInputParam || pick.indexOf('watch') >= 0,
      data: overlayOn || pick.indexOf('data') >= 0,
      tty: overlayOn || pick.indexOf('tty') >= 0,
      timer: overlayOn || pick.indexOf('timer') >= 0,
    };
    if (!parts.watch && !parts.data && !parts.tty && !parts.timer)
      return;

    const st = { keydown: 0, data: 0, tty: 0, synth: 0,
      lastKey: '-', lastData: '-', lastTty: '-' };
    const hex = function (s) {
      let out = '';
      for (let i = 0; i < s.length && i < 8; i++)
        out += (i ? ' ' : '') + ('0' + s.charCodeAt(i).toString(16)).slice(-2);
      return out || '-';
    };

    let el = null;
    const render = function () {
      if (!el) return;
      const k = getKernel && getKernel();
      const c = k && k.consoles && k.consoles[0];
      const t = c && c.tty;
      const fg = c && c.fgPid && k.tasks && k.tasks[c.fgPid];
      el.textContent = [
        'DSIX diag  (?diag=1)',
        'keydown    ' + st.keydown + '  last ' + st.lastKey,
        'xterm data ' + st.data + '  last ' + st.lastData,
        'tty input  ' + st.tty + '  last ' + st.lastTty,
        'synth      ' + st.synth,
        'tty        icanon=' + (t ? t.icanon : '?') +
          ' echo=' + (t ? t.echo : '?') + ' isig=' + (t ? t.isig : '?'),
        'queued     ' + (t ? t.queuedBytes : '?') + ' byte(s), ' +
          (t ? t.readers.length : '?') + ' reader(s)',
        'fg         ' + (fg ? (fg.name || fg.cmd || 'pid ' + fg.pid) : '-'),
        'term       ' + (term ? term.cols + 'x' + term.rows : '?') +
          '  font ' + (term && term.options ? term.options.fontSize : '?') +
          '  sab ' + (typeof SharedArrayBuffer !== 'undefined' ? 'yes' : 'no') +
          '  iso ' + (self.crossOriginIsolated ? 'yes' : 'no'),
        'input      ' + JSON.stringify(parts),
      ].join('\n');
    };

    if (overlayOn) {
      el = document.createElement('div');
      el.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:9999;' +
        'background:rgba(10,14,16,.93);color:#cfe3d8;border:1px solid #2f4a3c;' +
        'border-radius:6px;padding:8px 10px;font:11px/1.55 ui-monospace,Menlo,monospace;' +
        'white-space:pre;pointer-events:none;box-shadow:0 4px 18px rgba(0,0,0,.4)';
      el.textContent = 'DSIX diag';
      document.body.appendChild(el);
      render();
    }

    // the kernel object appears asynchronously; everything that needs it
    // goes through here
    let kernelNow = null;
    const kernelPoll = setInterval(function () {
      const k = getKernel && getKernel();
      if (!k) return;
      kernelNow = k;
      if (parts.tty) wrapTty(k);
      if (parts.timer) render();
    }, parts.timer ? 250 : 500);

    function wrapTty(k) {
      const t = k.consoles && k.consoles[0] && k.consoles[0].tty;
      if (!t || t.__diagWrapped) return;
      t.__diagWrapped = true;
      const orig = t.input.bind(t);
      t.input = function (d) {
        st.tty++;
        st.lastTty = hex(typeof d === 'string' ? d : String.fromCharCode.apply(null, d));
        const r = orig(d);
        render();
        return r;
      };
    }

    if (parts.data) {
      term.onData(function (d) {
        st.data++;
        st.lastData = hex(d);
        render();
      });
    }

    // The watchdog: if a keystroke produces no term.onData within a few
    // milliseconds, deliver it ourselves from the key event.  This is the
    // only path that does not depend on xterm's input layer at all.
    function synth(e) {
      if (e.ctrlKey && !e.altKey && !e.metaKey) {
        const k = (e.key || '').toLowerCase();
        if (k.length === 1 && k >= 'a' && k <= 'z')
          return String.fromCharCode(k.charCodeAt(0) - 96);
      }
      switch (e.key) {
        case 'Enter': return '\r';
        case 'Backspace': return '\x7f';
        case 'Tab': return e.shiftKey ? '\x1b[Z' : '\t';
        case 'Escape': return '\x1b';
        case 'ArrowUp': return '\x1b[A';
        case 'ArrowDown': return '\x1b[B';
        case 'ArrowRight': return '\x1b[C';
        case 'ArrowLeft': return '\x1b[D';
        case 'Home': return '\x1b[H';
        case 'End': return '\x1b[F';
        case 'Delete': return '\x1b[3~';
        case 'PageUp': return '\x1b[5~';
        case 'PageDown': return '\x1b[6~';
      }
      if (e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey)
        return e.key;
      return null;
    }

    if (parts.watch) {
      let pending = null;
      term.onData(function () {
        // xterm handled it after all: cancel the fallback
        if (pending) { clearTimeout(pending); pending = null; }
      });
      window.addEventListener('keydown', function (e) {
        st.keydown++;
        st.lastKey = e.key + '/' + e.keyCode + (e.isComposing ? ' comp' : '');
        render();
        if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
        // Only for keys aimed at this terminal: not the Chinese input box,
        // not the landing page's controls, not another tab's pane.
        const ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') &&
            !/xterm/.test(ae.className || ''))
          return;
        const landingEl = document.getElementById('landing');
        if (landingEl && landingEl.style.display !== 'none')
          return;
        if (term.element && term.element.offsetParent === null)
          return;
        const data = synth(e);
        if (data === null) return;
        if (pending) clearTimeout(pending);
        pending = setTimeout(function () {
          pending = null;
          const k = kernelNow || (getKernel && getKernel());
          if (!k) return;
          st.synth++;
          k.input(data);
          render();
        }, 30);
      }, true);
    }
    void kernelPoll;
  }

  // ---------------------------------------------------------- uploads
  // Files are written through the overlay's kernel.fs.  There is no
  // terminal echo: feedback goes to a toast over the terminal (and the
  // tree refreshes), because mixing messages into the shell's output is
  // confusing.
  const MAX_UPLOAD = 16 * 1024 * 1024;   // the overlay is memory
  // dropping on the terminal means "put it where the tree last expanded"
  let lastTargetDir = '/home/browsix';

  function toast(text, bad) {
    const el = document.getElementById('tree-toast');
    if (!el) return;
    el.textContent = text;
    el.style.color = bad ? '#f28b92' : '#a3e2b6';
    el.style.borderColor = bad ? '#5a2f33' : '#2f4a3c';
    el.style.background = bad ? '#3a2226' : '#22352b';
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.classList.remove('show'); }, 3200);
  }

  function joinPath(dir, name) {
    if (!dir || dir === '/') return '/' + name;
    return dir + '/' + name;
  }

  // where an upload should land: the directory the current shell is in,
  // so dragging a file into the terminal does the obvious thing.  Falls
  // back to the tree's last expanded directory, then /.
  function uploadTargetDir(explicit) {
    if (explicit) return explicit;
    try {
      const con = kernel && kernel.consoles && kernel.consoles[activeConsole];
      const pid = con && con.shellPid;
      const task = pid && kernel.tasks && kernel.tasks[pid];
      if (task && task.cwd) return task.cwd;
    } catch (e) {}
    return lastTargetDir || '/';
  }

  function uploadFiles(list, dir) {
    const files = Array.prototype.slice.call(list || []);
    if (!files.length) return;
    if (!kernel) { toast('文件系统还没就绪', true); return; }
    const target = uploadTargetDir(dir);
    let pending = files.length, ok = 0, failed = 0;

    const finishOne = function (good, name, err) {
      if (good) ok++; else { failed++; toast('上传失败 ' + name + ': ' + err, true); }
      if (--pending > 0) return;
      if (ok) {
        toast('已上传 ' + ok + ' 个文件 → ' + target);
        lastTreeSignature = '';       // the tree must show them now
        renderTree();
      }
    };

    files.forEach(function (file) {
      if (file.size > MAX_UPLOAD) {
        finishOne(false, file.name, '超过 16 MB');
        return;
      }
      const reader = new FileReader();
      reader.onload = function () {
        const bytes = new Uint8Array(reader.result);
        try {
          kernel.fs.writeFile(joinPath(target, file.name),
            window.Buffer ? new window.Buffer(bytes) : bytes, function (err) {
              finishOne(!err, file.name, err);
            });
        } catch (e) {
          finishOne(false, file.name, e);
        }
      };
      reader.onerror = function () { finishOne(false, file.name, '读取失败'); };
      reader.readAsArrayBuffer(file);
    });
  }

  function wireUploads() {
    const input = document.getElementById('file-input');
    document.getElementById('btn-upload').addEventListener('click', function () {
      input.click();
    });
    input.addEventListener('change', function () {
      uploadFiles(input.value ? input.files : null, null);
      input.value = '';
    });

    // drop on the terminal -> the directory the tree expanded last
    ['dragenter', 'dragover'].forEach(function (ev) {
      termEl.addEventListener(ev, function (e) {
        e.preventDefault();
        e.stopPropagation();
        termEl.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      termEl.addEventListener(ev, function (e) {
        e.preventDefault();
        termEl.classList.remove('dragover');
      });
    });
    termEl.addEventListener('dragover', function (e) {
      if (e.dataTransfer) {
        try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
      }
    });
    termEl.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      termEl.classList.remove('dragover');
      const dt = e.dataTransfer;
      if (dt && dt.files && dt.files.length) uploadFiles(dt.files, null);
    });
  }

  function dirnameOf(path) {
    const i = path.lastIndexOf('/');
    return i <= 0 ? '/' : path.slice(0, i);
  }

  // ------------------------------------------------------- file tree
  // A lazily expanded view of the mounted filesystem.  It reads through
  // kernel.fs (the overlay) with the sync API, which is what works here;
  // expansion state is remembered in localStorage.
  const treeEl = document.getElementById('tree');
  const treeListEl = document.getElementById('tree-list');
  const treeBtn = document.getElementById('btn-tree');
  const TREE_STATE_KEY = 'browsix.tree';
  let expanded = new Set(['/', '/home', '/home/browsix']);
  let treeVisible = false;
  let lastTreeSignature = '';

  try {
    const saved = JSON.parse(localStorage.getItem(TREE_STATE_KEY) || 'null');
    if (Array.isArray(saved)) expanded = new Set(saved);
  } catch (e) { /* ignore */ }

  function saveTreeState() {
    try { localStorage.setItem(TREE_STATE_KEY, JSON.stringify([...expanded])); } catch (e) {}
  }

  function humanSize(n) {
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + 'K';
    return (n / 1024 / 1024).toFixed(1) + 'M';
  }

  // Returns a compact signature so the panel only re-renders on change.
  function nodeFor(path, name, depth) {
    let st;
    try { st = kernel.fs.statSync(path); } catch (e) { return null; }
    const dir = st.isDirectory();
    return { path: path, name: name, dir: dir, size: st.size || 0, depth: depth };
  }

  function childrenOf(path) {
    let names = [];
    try { names = kernel.fs.readdirSync(path); } catch (e) { return []; }
    names.sort();
    const out = [];
    for (const n of names) {
      if (n === '.deletedFiles.log') continue;   // OverlayFS bookkeeping
      const p = path === '/' ? '/' + n : path + '/' + n;
      const node = nodeFor(p, n, 0);
      if (node) out.push(node);
    }
    return out;
  }

  // ------------------------------------------------------- preview
  // Every file gets a preview of its first 8 KiB: text is decoded, anything
  // with NUL bytes is shown as a hex dump instead of being refused.
  const previewEl = document.getElementById('tree-preview');
  const previewName = document.getElementById('preview-name');
  const previewMeta = document.getElementById('preview-meta');
  const previewBody = document.getElementById('preview-body');
  const previewResizer = document.getElementById('preview-resizer');
  let selectedPath = '';
  const PREVIEW_BYTES = 8 * 1024;
  const PREVIEW_MAX_LINES = 600;

  function byteAt(buf, i) {
    return (typeof buf.readUInt8 === 'function' ? buf.readUInt8(i) : buf[i]) & 0xff;
  }

  // Read at most `n` bytes without slurping a 7 MB binary.
  function readCapped(path, n) {
    let fd = null;
    try {
      fd = kernel.fs.openSync(path, 'r');
      const total = (kernel.fs.fstatSync(fd).size) || 0;
      const want = Math.min(total, n);
      const out = new Uint8Array(want);
      const tmp = new window.Buffer(want);
      let got = 0;
      while (got < want) {
        const chunk = kernel.fs.readSync(fd, tmp, got, want - got, got);
        if (!chunk) break;
        got += chunk;
      }
      for (let i = 0; i < got; i++)
        out[i] = byteAt(tmp, i);
      return { bytes: out.subarray(0, got), size: total };
    } catch (e) {
      /* fall back to a plain read below */
    } finally {
      if (fd !== null) {
        try { kernel.fs.closeSync(fd); } catch (e) {}
      }
    }
    try {
      const buf = kernel.fs.readFileSync(path);
      const total = buf.length || 0;
      const want = Math.min(total, n);
      const out = new Uint8Array(want);
      for (let i = 0; i < want; i++) out[i] = byteAt(buf, i);
      return { bytes: out, size: total };
    } catch (e) {
      return { error: e };
    }
  }

  function isBinary(bytes) {
    const n = Math.min(bytes.length, 4096);
    for (let i = 0; i < n; i++) {
      const b = bytes[i];
      if (b === 0) return true;
      if (b < 7 || (b > 13 && b < 32)) return true;
    }
    return false;
  }

  function hexDump(bytes) {
    const lines = [];
    for (let off = 0; off < bytes.length; off += 16) {
      const end = Math.min(off + 16, bytes.length);
      let hex = '';
      let asc = '';
      for (let i = 0; i < 16; i++) {
        if (off + i < end) {
          const b = bytes[off + i];
          hex += (b < 16 ? '0' : '') + b.toString(16) + ' ';
          asc += (b >= 32 && b < 127) ? String.fromCharCode(b) : '.';
        } else {
          hex += '   ';
        }
        if (i === 7) hex += ' ';
      }
      const pad = ('00000000' + off.toString(16)).slice(-8);
      lines.push(pad + '  ' + hex + ' |' + asc + '|');
    }
    return lines.join('\n');
  }

  function showPreview(path, size) {
    if (!kernel) return;
    const r = readCapped(path, PREVIEW_BYTES);
    previewName.textContent = path;
    if (r.error) {
      previewBody.textContent = '(无法读取: ' + r.error + ')';
      previewMeta.textContent = '';
      previewEl.classList.add('show');
      return;
    }
    const bytes = r.bytes;
    const total = r.size || size || bytes.length;
    const truncated = total > bytes.length;
    const suffix = truncated ? ' · 前 ' + Math.round(bytes.length / 1024) + 'KB' : '';

    if (isBinary(bytes)) {
      previewBody.textContent = hexDump(bytes);
      previewMeta.textContent = humanSize(total) + ' · hex' + suffix;
    } else {
      let text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const lines = text.split('\n');
      if (lines.length > PREVIEW_MAX_LINES) {
        previewBody.textContent = lines.slice(0, PREVIEW_MAX_LINES).join('\n');
        previewMeta.textContent = humanSize(total) + ' · 前 ' + PREVIEW_MAX_LINES + ' 行' + suffix;
      } else {
        previewBody.textContent = text;
        previewMeta.textContent = humanSize(total) + suffix;
      }
    }
    previewEl.classList.add('show');
  }

  // ---- download ------------------------------------------------------
  // Backups (and anything else worth keeping) can only leave the browser
  // through a download, so the preview pane owns one.
  const downloadBtn = document.getElementById('btn-preview-download');

  function readWhole(path) {
    try {
      const buf = kernel.fs.readFileSync(path);
      const n = buf.length || 0;
      const out = new Uint8Array(n);
      for (let i = 0; i < n; i++) out[i] = byteAt(buf, i);
      return { bytes: out };
    } catch (e) {
      return { error: e };
    }
  }

  function downloadSelected() {
    if (!selectedPath || !kernel) return;
    const r = readWhole(selectedPath);
    if (r.error) { toast('下载失败: ' + (r.error.message || r.error), true); return; }
    const blob = new Blob([r.bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedPath.replace(/\/$/, '').split('/').pop() || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    toast('已下载 ' + a.download + '（' + r.bytes.length + ' 字节）');
  }

  if (downloadBtn) downloadBtn.addEventListener('click', downloadSelected);

  // ---- auto-wrap toggle -------------------------------------
  const WRAP_KEY = 'browsix.previewWrap';
  const wrapBtn = document.getElementById('btn-preview-wrap');

  function setWrap(on) {
    previewBody.classList.toggle('wrap', on);
    if (wrapBtn) wrapBtn.classList.toggle('on', on);
    try { localStorage.setItem(WRAP_KEY, on ? '1' : '0'); } catch (e) {}
  }
  if (wrapBtn) {
    wrapBtn.addEventListener('click', function () {
      setWrap(!previewBody.classList.contains('wrap'));
    });
  }
  try { setWrap(localStorage.getItem(WRAP_KEY) === '1'); } catch (e) {}

  const previewClose = document.getElementById('btn-preview-close');
  if (previewClose) previewClose.addEventListener('click', function () {
    previewEl.classList.remove('show');
    selectedPath = '';
    lastTreeSignature = '';
    renderTree();
  });

  // ---- resizable preview -------------------------------------
  const PREVIEW_H_KEY = 'browsix.previewH';
  try {
    const saved = Number(localStorage.getItem(PREVIEW_H_KEY));
    if (saved > 60) previewEl.style.setProperty('--preview-h', saved + 'px');
  } catch (e) {}

  if (previewResizer) {
    previewResizer.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      const startY = ev.clientY;
      const startH = previewEl.getBoundingClientRect().height;
      const maxH = Math.max(120, treeEl.getBoundingClientRect().height * 0.85);
      previewResizer.classList.add('dragging');
      previewResizer.setPointerCapture(ev.pointerId);
      const move = function (e2) {
        const h = Math.min(maxH, Math.max(60, startH + (startY - e2.clientY)));
        previewEl.style.setProperty('--preview-h', Math.round(h) + 'px');
      };
      const up = function (e2) {
        previewResizer.classList.remove('dragging');
        previewResizer.releasePointerCapture(ev.pointerId);
        previewResizer.removeEventListener('pointermove', move);
        previewResizer.removeEventListener('pointerup', up);
        const h = Math.round(previewEl.getBoundingClientRect().height);
        try { localStorage.setItem(PREVIEW_H_KEY, String(h)); } catch (err) {}
      };
      previewResizer.addEventListener('pointermove', move);
      previewResizer.addEventListener('pointerup', up);
    });
  }

  function renderTree() {
    if (!kernel) return;
    const rows = [];
    const walk = (path, depth) => {
      const kids = childrenOf(path);
      for (const k of kids) {
        rows.push({ node: k, depth: depth });
        if (k.dir && expanded.has(k.path))
          walk(k.path, depth + 1);
      }
    };
    walk('/', 0);

    const sig = rows.map(r => r.node.path + ':' + r.node.dir + ':' + r.node.size).join('|');
    if (sig === lastTreeSignature) return;
    lastTreeSignature = sig;

    const frag = document.createDocumentFragment();
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '(空)';
      frag.appendChild(empty);
    }
    for (const r of rows) {
      const n = r.node;
      const row = document.createElement('div');
      row.className = 'row ' + (n.dir ? 'dir' : 'file');
      row.style.paddingLeft = (8 + r.depth * 12) + 'px';
      row.title = n.path;
      row.dataset.path = n.path;
      row.dataset.dir = n.dir ? '1' : '0';
      if (n.path === selectedPath) row.classList.add('sel');
      const tw = document.createElement('span');
      tw.className = 'tw';
      tw.textContent = n.dir ? (expanded.has(n.path) ? '▾' : '▸') : '';
      const label = document.createElement('span');
      label.textContent = n.name;
      row.appendChild(tw);
      row.appendChild(label);
      if (!n.dir) {
        const sz = document.createElement('span');
        sz.className = 'sz';
        sz.textContent = humanSize(n.size);
        row.appendChild(sz);
      }
      row.addEventListener('click', function () {
        if (n.dir) {
          if (expanded.has(n.path)) {
            expanded.delete(n.path);
          } else {
            expanded.add(n.path);
            lastTargetDir = n.path;     // where a terminal drop lands
          }
          saveTreeState();
          lastTreeSignature = '';       // force re-render
          renderTree();
          return;
        }
        // single click previews, double click types the path
        selectedPath = n.path;
        showPreview(n.path, n.size);
        lastTreeSignature = '';
        renderTree();
      });
      row.addEventListener('dblclick', function () {
        if (n.dir) return;
        if (kernel && inputReady) {
          kernel.input(n.path + ' ');
          term.focus();
        }
      });
      frag.appendChild(row);
    }
    treeListEl.replaceChildren(frag);
  }

  // --------------------------------------------------- drop on the tree
  let dropRow = null;

  function targetForRow(row) {
    if (!row) return '/';                       // blank area -> root
    const path = row.dataset.path;
    return row.dataset.dir === '1' ? path : dirnameOf(path);
  }

  function clearDropHighlight() {
    if (dropRow) dropRow.classList.remove('drop-target');
    dropRow = null;
    treeListEl.classList.remove('drop-root');
  }

  treeListEl.addEventListener('dragover', function (e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
    }
    const row = e.target.closest ? e.target.closest('.row') : null;
    if (row !== dropRow) {
      clearDropHighlight();
      dropRow = row;
      if (row) row.classList.add('drop-target');
      else treeListEl.classList.add('drop-root');
    }
  });
  treeListEl.addEventListener('dragleave', function (e) {
    if (e.target === treeListEl)
      clearDropHighlight();
  });
  treeListEl.addEventListener('drop', function (e) {
    e.preventDefault();
    e.stopPropagation();
    const row = e.target.closest ? e.target.closest('.row') : null;
    const dir = targetForRow(row);
    clearDropHighlight();
    if (row && row.dataset.dir !== '1') {
      // dropped on a file: land next to it, which is what people expect
      expanded.add(dir);
      saveTreeState();
    } else if (row) {
      expanded.add(dir);          // dropped on a directory: open it
      saveTreeState();
    }
    lastTargetDir = dir;
    const dt = e.dataTransfer;
    if (dt && dt.files && dt.files.length) uploadFiles(dt.files, dir);
  });

  // ---- resizable tree width ---------------------------------
  const TREE_W_KEY = 'browsix.treeW';
  const treeResizer = document.getElementById('tree-resizer');

  function clampTreeWidth(w) {
    const bodyW = document.getElementById('body').getBoundingClientRect().width;
    return Math.round(Math.min(Math.max(w, 160), Math.max(220, bodyW * 0.6)));
  }

  function applyTreeWidth(w, syncTerm) {
    const width = clampTreeWidth(w);
    treeEl.style.setProperty('--tree-w', width + 'px');
    if (syncTerm) syncTerminalSize();
    return width;
  }

  // the terminal must be re-measured whenever the panel changes size,
  // otherwise dash keeps wrapping at the old column count
  let resizeRaf = 0;
  function syncTerminalSize() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = 0;
      fit.fit();
      if (kernel) kernel.resizeTerminal(term.cols, term.rows);
    });
  }

  try {
    const savedW = Number(localStorage.getItem(TREE_W_KEY));
    if (savedW > 0) treeEl.style.setProperty('--tree-w', clampTreeWidth(savedW) + 'px');
  } catch (e) {}

  if (treeResizer) {
    treeResizer.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      const startX = ev.clientX;
      const startW = treeEl.getBoundingClientRect().width;
      treeEl.classList.add('resizing');
      treeResizer.classList.add('dragging');
      treeResizer.setPointerCapture(ev.pointerId);
      const move = function (e2) {
        applyTreeWidth(startW + (startX - e2.clientX), true);
      };
      const up = function () {
        treeEl.classList.remove('resizing');
        treeResizer.classList.remove('dragging');
        treeResizer.removeEventListener('pointermove', move);
        treeResizer.removeEventListener('pointerup', up);
        const w = Math.round(treeEl.getBoundingClientRect().width);
        try { localStorage.setItem(TREE_W_KEY, String(w)); } catch (e) {}
        syncTerminalSize();
      };
      treeResizer.addEventListener('pointermove', move);
      treeResizer.addEventListener('pointerup', up);
    });
  }

  function setTreeVisible(on) {
    treeVisible = on;
    treeEl.classList.toggle('open', on);
    treeBtn.style.background = on ? '#353d42' : '';
    try { localStorage.setItem('browsix.treeOpen', on ? '1' : '0'); } catch (e) {}
    // the terminal got narrower/wider
    setTimeout(syncTerminalSize, 140);
    if (on) renderTree();
  }

  if (treeBtn) treeBtn.addEventListener('click', function () { setTreeVisible(!treeVisible); });
  const treeRefresh = document.getElementById('btn-tree-refresh');
  if (treeRefresh) treeRefresh.addEventListener('click', function () {
    lastTreeSignature = '';
    renderTree();
  });

  // cheap poll: the kernel has no change events, and readdirSync on this
  // filesystem is just a hash-map walk
  setInterval(function () {
    if (treeVisible && kernel) renderTree();
  }, 1000);

  // Everything the user types goes through here, whether it came from a
  // normal key or from the IME bridge below.
  function sendInput(data) {
    if (!data) return;
    if (!inputReady) {
      pendingInput += data;
      return;
    }
    kernel.input(data);
  }

  // --- IME bridge -------------------------------------------------------
  //
  // With fcitx on Linux, the first composition of a session is often lost:
  // the candidate box commits the text, but xterm's onData never fires --
  // until the next keypress (Enter in the candidate box) flushes it.  So we
  // listen to the helper textarea ourselves and forward the composition
  // when xterm did not, then suppress the duplicate if xterm delivers it a
  // tick later.
  let imeSuppress = null;
  let lastOnData = '';
  let lastOnDataAt = 0;

  function wireIme(t, send) {
    const ta = t.textarea;
    if (!ta) return;
    let compText = '';
    t.onData(function (data) {
      lastOnData = data;
      lastOnDataAt = Date.now();
    });
    ta.addEventListener('compositionstart', function () {
      compText = '';
      if (document.activeElement !== ta) t.focus();
    });
    ta.addEventListener('compositionupdate', function (e) {
      if (e.data) compText = e.data;
    });
    ta.addEventListener('compositionend', function (e) {
      const text = e.data || compText;
      compText = '';
      if (!text) return;
      // xterm dispatches synchronously inside its own handler, which ran
      // before ours when it handled the event
      if (lastOnData === text && Date.now() - lastOnDataAt < 120) return;
      const stamp = Date.now();
      setTimeout(function () {
        // ... or it dispatches on a later tick
        if (lastOnData === text && lastOnDataAt >= stamp) return;
        imeSuppress = { text: text, until: Date.now() + 150 };
        send(text);
      }, 20);
    });
  }

  // Console 0's keyboard/resize wiring is registered once; every console
  // (including 0) then goes through startSession() to get its sink and its
  // login shell.
  function startSession(id) {
    const t = termOf(id);
    if (!t) return;
    kernel.attachConsole(id, {
      rows: t.rows,
      cols: t.cols,
      // processes -> screen
      onWrite: function (data) {
        if (id === 0 && !inputReady) {
          inputReady = true;
          if (pendingInput) {
            const buffered = pendingInput;
            pendingInput = '';
            kernel.input(buffered);
          }
        }
        t.write(data);
      },
    });

    if (id === 0) {
      t.reset();
      t.write('\x1b[1;32mDSIX\x1b[0m 1.1 \x1b[2m「Armor」\x1b[0m — POSIX in your browser\r\n');
      t.write('内核已启动，文件系统已挂载。\r\n\r\n');
    } else {
      t.write('\x1b[1;32mDSIX\x1b[0m — 虚拟终端 /dev/' + tabName(id) + '\r\n\r\n');
    }

    // the terminal is fed its input from the kernel, so dash sees a
    // real controlling terminal and comes up in interactive mode
    startLogin(id);
  }

  function startLogin(id) {
    if (id === 0) shellPid = 0;
    const done = function (pid, code) { attachSession(id, pid, code); };
    // ?user=NAME: write the one-shot marker before every session so that
    // a restart (login exits) logs the same user straight back in
    if (autoUser) {
      const user = autoUser;
      kernel.fs.writeFile('/tmp/.autologin', user, function () {
        kernel.systemTtyOn(id, '/bin/login', done);
      });
      return;
    }
    kernel.systemTtyOn(id, '/bin/login', done);
  }

  function attachSession(id, pid, code) {
    const t = termOf(id);
    const con = kernel.consoles && kernel.consoles[id];

    // login hands the terminal to the shell it spawns; when that shell is
    // still running, login exiting is not the end of the session.  Once
    // the shell is gone too, this really is the end -- start a new login.
    const adopted = con && kernel.tasks && kernel.tasks[con.shellPid];
    if (adopted && adopted.state !== 3 /* Zombie */ && con.shellPid !== pid) {
      if (id === 0) shellPid = 0;
      return;
    }
    if (id === 0) shellPid = 0;
    if (code === 42) {
      // ^D at the login prompt: leave the console alone
      if (id === 0) setStatus('', '会话已结束');
      if (t) t.write('\r\n\x1b[33m[session ended]\x1b[0m\r\n');
      return;
    }
    if (code === 0) {
      // login exits after a shell ends: start a fresh one (getty)
      startLogin(id);
      return;
    }
    // killed (signal, wedged runtime, worker crash): bring the
    // session back rather than leaving a dead terminal behind
    if (id === 0) setStatus('err', 'shell 异常退出（code ' + code + '），正在恢复…');
    if (t) t.write('\r\n\x1b[31m[shell exited: ' + code + ' — 正在重启会话]\x1b[0m\r\n');
    setTimeout(function () {
      if (!kernel) return;
      if (id === 0) setStatus('on', '已恢复 — 浏览器内的 POSIX 环境');
      startLogin(id);
    }, 300);
  }

  const clearBtn = document.getElementById('btn-clear');
  if (clearBtn) clearBtn.addEventListener('click', function () {
    if (!kernel || !kernel.clearPersisted) return;
    // this throws away everything the user cannot get back from the image,
    // so say how to keep a copy first
    try {
      const ok = window.confirm('这会删除浏览器里保存的全部文件，包括已安装的软件包。\n\n' +
        '想留底：在终端里跑 dsixbackup，然后在文件树里点生成的 .zip，\n' +
        '用预览栏右上角的 ⭳ 下载到主机。\n\n确定清空？');
      if (!ok) return;
    } catch (e) {}
    clearBtn.disabled = true;
    kernel.clearPersisted(function () {
      location.reload();
    });
  });

  document.getElementById('btn-restart').addEventListener('click', function () {
    if (shellPid) {
      try { kernel.kill(shellPid); } catch (e) {}
    }
    location.reload();
  });

  window.addEventListener('resize', function () { refit(); });

  function refit() {
    if (!kernel) return;
    if (activeTab === 'serial') {
      try { serialFit.fit(); } catch (e) {}
      return;
    }
    const pane = paneOf(activeConsole);
    if (!pane) return;
    try { pane.fit.fit(); } catch (e) {}
    kernel.resizeConsole(activeConsole, pane.term.cols, pane.term.rows);
  }

  // the log ring only grows while the tab is open; draining lazily keeps
  // switch-in cheap and avoids writing to a hidden xterm forever
  setInterval(function () {
    if (!kernel || typeof kernel.serialRead !== 'function' || activeTab !== 'serial')
      return;
    const d = kernel.serialRead();
    if (d) serialTerm.write(d.indexOf('\n') >= 0 ? d.replace(/\n/g, '\r\n') : d);
  }, 200);

  // --- dock: on-screen keys + Chinese input -----------------------------
  //
  // A phone keyboard has letters but no Esc, no Tab, no arrows and no
  // Ctrl -- which is most of what a shell is for.  And its IME often
  // cannot reach xterm's hidden textarea at all, so Chinese goes nowhere.
  // Two small docks under the terminal fix both:
  //
  //   * #vk  writes the escape sequences for the missing keys straight
  //          into the tty, exactly as if the user had a real keyboard
  //   * #ime-bar  is an ordinary <input>: the phone's own IME composes
  //          in it, then the finished text is handed to the kernel as
  //          text (Tty.paste), not as keystrokes
  //
  // Buttons fire on pointerdown with preventDefault, so tapping one
  // never moves focus away from xterm or the input box -- otherwise the
  // phone keyboard would fold away on every Esc.

  function emitToTerminal(data) {
    if (!data || activeTab === 'serial') return;
    if (activeConsole === 0) sendInput(data);
    else if (kernel) kernel.inputConsole(activeConsole, data);
  }

  function pasteToTerminal(text) {
    if (!kernel || !kernel.pasteConsole) return;
    if (activeTab === 'serial') return;
    kernel.pasteConsole(activeConsole, text);
  }

  const VK_KEYS = {
    esc:   ['Esc', '\x1b'],
    tab:   ['Tab', '\t'],
    cc:    ['^C', '\x03', 'warn'],
    cd:    ['^D', '\x04'],
    cz:    ['^Z', '\x1a'],
    cl:    ['^L', '\x0c'],
    left:  ['←', '\x1b[D'],
    up:    ['↑', '\x1b[A'],
    down:  ['↓', '\x1b[B'],
    right: ['→', '\x1b[C'],
    home:  ['Home', '\x1b[H'],
    end:   ['End', '\x1b[F'],
    del:   ['Del', '\x1b[3~'],
    bs:    ['⌫', '\x7f'],
    ins:   ['Ins', '\x1b[2~'],
    pgup:  ['PgUp', '\x1b[5~'],
    pgdn:  ['PgDn', '\x1b[6~'],
    ca:    ['^A', '\x01'],
    ce:    ['^E', '\x05'],
    cu:    ['^U', '\x15'],
    ck:    ['^K', '\x0b'],
    cr:    ['^R', '\x12'],
    cw:    ['^W', '\x17'],
    cp:    ['^P', '\x10'],
    cn:    ['^N', '\x0e'],
    f1:    ['F1', '\x1bOP'],
    f2:    ['F2', '\x1bOQ'],
    f3:    ['F3', '\x1bOR'],
    f4:    ['F4', '\x1bOS'],
    f5:    ['F5', '\x1b[15~'],
    f6:    ['F6', '\x1b[17~'],
    f7:    ['F7', '\x1b[18~'],
    f8:    ['F8', '\x1b[19~'],
    f9:    ['F9', '\x1b[20~'],
    f10:   ['F10', '\x1b[21~'],
    f11:   ['F11', '\x1b[23~'],
    f12:   ['F12', '\x1b[24~'],
  };

  const VK_ROW_MAIN = ['esc', 'tab', 'cc', 'cd', 'left', 'up', 'down', 'right', 'bs'];
  // Everything the main row does not have room for.  One panel rather
  // than three: on a phone this is four wrapped rows, and it only costs
  // screen space while the user is reaching for ^Z or F5.
  const VK_ROW_MORE = ['cz', 'cl', 'ca', 'ce', 'cu', 'ck', 'cr', 'cw', 'cp', 'cn',
    'home', 'end', 'del', 'ins', 'pgup', 'pgdn',
    'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12'];
  const VK_SYMBOLS = '|&~$`\\/-_=+*?()[]{}<>#@!%"\';:'.split('');

  let vkOn = false;
  let imeOn = false;
  let fnOn = false;

  const dockEl = document.getElementById('dock');
  const vkEl = document.getElementById('vk');
  const imeBarEl = document.getElementById('ime-bar');
  const imeInput = document.getElementById('ime-input');
  const vkMainEl = document.getElementById('vk-main');
  const vkMoreEl = document.getElementById('vk-more');
  const vkBtn = document.getElementById('btn-vk');
  const imeBtn = document.getElementById('btn-ime');

  function store(key, value) {
    try { localStorage.setItem(key, value ? '1' : '0'); } catch (e) {}
  }

  /**
   * Emit on pointerdown and swallow the click that follows, so a tap
   * does not move focus.  Keyboard activation (Enter/Space on a focused
   * button) has no pointerdown and still works.
   */
  function bindKey(btn, fire) {
    let fromPointer = 0;
    btn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      fromPointer = Date.now();
      fire();
    });
    btn.addEventListener('click', function (e) {
      if (Date.now() - fromPointer < 600) return;
      e.preventDefault();
      fire();
    });
    return btn;
  }

  function makeKey(label, fire, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'k' + (cls ? ' ' + cls : '');
    b.textContent = label;
    return bindKey(b, fire);
  }

  function buildDock() {
    if (!dockEl) return;

    let fnBtn = null;
    VK_ROW_MAIN.forEach(function (id) {
      const k = VK_KEYS[id];
      const b = makeKey(k[0], function () { emitToTerminal(k[1]); }, k[2]);
      b.setAttribute('data-key', id);
      vkMainEl.appendChild(b);
    });
    fnBtn = makeKey('Fn', function () {
      fnOn = !fnOn;
      vkMoreEl.classList.toggle('on', fnOn);
      fnBtn.classList.toggle('on', fnOn);
      applyDock();
    });
    fnBtn.setAttribute('data-key', 'fn');
    fnBtn.title = '更多键：Ctrl 组合、Home/End、方向区的 Ins/Del、F1-F12、符号';
    vkMainEl.appendChild(fnBtn);

    VK_ROW_MORE.forEach(function (id) {
      const k = VK_KEYS[id];
      const b = makeKey(k[0], function () { emitToTerminal(k[1]); }, k[2]);
      b.setAttribute('data-key', id);
      vkMoreEl.appendChild(b);
    });
    VK_SYMBOLS.forEach(function (ch) {
      const b = makeKey(ch, function () { emitToTerminal(ch); }, 'sym');
      b.setAttribute('data-key', 'sym:' + ch);
      vkMoreEl.appendChild(b);
    });

    if (vkBtn) {
      vkBtn.addEventListener('click', function () {
        vkOn = !vkOn;
        store('dsix.vk', vkOn);
        applyDock();
      });
    }
    if (imeBtn) {
      imeBtn.addEventListener('click', function () {
        imeOn = !imeOn;
        store('dsix.ime', imeOn);
        applyDock();
        if (imeOn) setTimeout(function () { try { imeInput.focus(); } catch (e) {} }, 0);
      });
    }

    const sendBtn = document.getElementById('ime-send');
    const insertBtn = document.getElementById('ime-insert');
    if (sendBtn) bindKey(sendBtn, function () { sendIme(true); });
    if (insertBtn) bindKey(insertBtn, function () { sendIme(false); });

    if (imeInput) {
      imeInput.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229)
          return;                     // still composing: let the IME have it
        e.preventDefault();
        sendIme(!e.shiftKey);         // Shift+Enter inserts without running
      });
    }

    // a phone gets the special keys by default; a saved choice wins
    let saved = null;
    let savedIme = null;
    try {
      saved = localStorage.getItem('dsix.vk');
      savedIme = localStorage.getItem('dsix.ime');
    } catch (e) {}
    if (saved !== null) {
      vkOn = saved === '1';
    } else {
      try { vkOn = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) {}
    }
    if (savedIme !== null)
      imeOn = savedIme === '1';

    applyDock();
  }

  function sendIme(withEnter) {
    if (!imeInput) return;
    const text = imeInput.value;
    if (!text && !withEnter) return;       // nothing to insert
    // A terminal's Enter key is CR, not LF.  The shell accepts either,
    // but full-screen programs do not: in nano 0x0A is ^J (justify),
    // so pasting "...\n" justified the paragraph instead of ending the
    // line.
    pasteToTerminal(withEnter ? text + '\r' : text);
    imeInput.value = '';
    // Hand the keyboard back to the terminal.  The bar exists to get a
    // line *into* the program (a Chinese IME the browser cannot reach),
    // not to keep the focus: leaving it here made a running full-screen
    // program look keyboard-dead, because every later keystroke landed in
    // this input box instead of the tty.
    const pane = paneOf(activeConsole);
    if (pane && pane.term) {
      try { pane.term.focus(); } catch (e) {}
    }
  }

  function applyDock() {
    if (!dockEl) return;
    vkEl.style.display = vkOn ? '' : 'none';
    imeBarEl.style.display = imeOn ? '' : 'none';
    const open = vkOn || imeOn;
    dockEl.style.display = open ? 'block' : 'none';
    if (vkBtn) {
      vkBtn.classList.toggle('active', vkOn);
      vkBtn.setAttribute('aria-pressed', String(vkOn));
    }
    if (imeBtn) imeBtn.setAttribute('aria-pressed', String(imeOn));
    // the terminal ends where the dock begins: measure, then refit, or
    // the last row of the screen hides behind the keys
    const h = open ? dockEl.offsetHeight : 0;
    document.documentElement.style.setProperty('--dock-h', h + 'px');
    refit();
  }

  wireIme(term, sendInput);
  // a click anywhere in the terminal area must give the keyboard focus
  // back to xterm (fcitx will not compose without it)
  termEl.addEventListener('mousedown', function () {
    setTimeout(function () { try { term.focus(); } catch (e) {} }, 0);
  });
  moreEl.addEventListener('mousedown', function (e) {
    let el = e.target;
    while (el && el !== moreEl && !el.classList.contains('xterm')) el = el.parentNode;
    setTimeout(function () {
      const pane = paneOf(activeConsole);
      if (pane) { try { pane.term.focus(); } catch (err) {} }
    }, 0);
  });

  // Toolbar buttons must not take the keyboard focus: on a phone that
  // folds the on-screen keyboard away on every tap, and on a desktop it
  // silently swallows the next typed character.
  document.querySelectorAll('#bar button').forEach(function (b) {
    b.addEventListener('pointerdown', function (e) { e.preventDefault(); });
  });

  term.focus();
  buildDock();
  boot();
})();
