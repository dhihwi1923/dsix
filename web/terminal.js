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

  const term = new Terminal({
    cursorBlink: true,
    fontSize: 14,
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

  function setStatus(cls, title) {
    statusEl.className = 'dot' + (cls ? ' ' + cls : '');
    titleEl.textContent = title;
  }

  let kernel = null;
  let shellPid = 0;
  // keystrokes typed before the shell prints its prompt are queued,
  // otherwise they race with the prompt and interleave badly
  let inputReady = false;
  let pendingInput = '';

  wireUploads();

  function boot() {
    setStatus('', '正在装载文件系统…');
    window.Boot('XmlHttpRequest', ['index.json', 'fs', true], function (err, k) {
      if (err) {
        setStatus('err', '启动失败：' + err);
        term.write('\r\n\x1b[31m启动失败: ' + String(err) + '\x1b[0m\r\n');
        console.error(err);
        return;
      }
      kernel = k;
      window.kernel = k;
      setStatus('', '正在恢复上次的文件…');
      // replay the snapshot before the shell starts, so `ls` already shows it
      k.restorePersist(function () {
        setStatus('on', '就绪 — 浏览器内的 POSIX 环境');
        startShell();
        let wantTree = true;
        try { wantTree = localStorage.getItem('browsix.treeOpen') !== '0'; } catch (e) {}
        setTreeVisible(wantTree);
      });
    }, { readOnly: false });
  }

  // ---------------------------------------------------------- uploads
  // The root filesystem is served read-only over XHR with an in-memory
  // overlay, so writing a file from the page is just kernel.fs.writeFile.
  // Files land in the shell's current directory (which is what a user
  // expects from "upload"), or /home/browsix before the shell exists.
  function uploadDir() {
    try {
      const t = kernel && kernel.tasks[kernel.ttyShellPid];
      if (t && t.cwd) return t.cwd;
    } catch (e) { /* fall through */ }
    return '/home/browsix';
  }

  function announce(text, color) {
    term.write('\r\n\x1b[' + (color || '33') + 'm' + text + '\x1b[0m\r\n');
  }

  const MAX_UPLOAD = 16 * 1024 * 1024;   // the overlay is memory, keep it sane

  function uploadFiles(list) {
    const files = Array.prototype.slice.call(list || []);
    if (!files.length) return;
    if (!kernel) { announce('文件系统还没就绪，稍后重试', '31'); return; }
    const dir = uploadDir();
    let pending = files.length;
    files.forEach(function (file) {
      if (file.size > MAX_UPLOAD) {
        announce('跳过 ' + file.name + '（超过 16 MB）', '31');
        if (--pending === 0) announce('上传结束', '32');
        return;
      }
      const reader = new FileReader();
      reader.onload = function () {
        const bytes = new Uint8Array(reader.result);
        const target = (dir === '/' ? '' : dir) + '/' + file.name;
        // BrowserFS accepts a Uint8Array; a string would corrupt binaries
        try {
          kernel.fs.writeFile(target, window.Buffer ? new window.Buffer(bytes) : bytes, function (err) {
            if (err) announce('上传失败 ' + file.name + ': ' + err, '31');
            else announce('已上传 ' + target + '  (' + file.size + ' 字节)', '32');
            if (--pending === 0) announce('上传结束，可以 cat / 运行它了', '32');
          });
        } catch (e) {
          announce('上传失败 ' + file.name + ': ' + e, '31');
          if (--pending === 0) announce('上传结束', '32');
        }
      };
      reader.onerror = function () {
        announce('读取失败 ' + file.name, '31');
        if (--pending === 0) announce('上传结束', '32');
      };
      reader.readAsArrayBuffer(file);
    });
  }

  function wireUploads() {
    const input = document.getElementById('file-input');
    document.getElementById('btn-upload').addEventListener('click', function () {
      input.click();
    });
    input.addEventListener('change', function () {
      uploadFiles(input.value ? input.files : null);
      input.value = '';
    });

    // drag & drop onto the terminal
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
    termEl.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      termEl.classList.remove('dragover');
      const dt = e.dataTransfer;
      if (dt && dt.files && dt.files.length) uploadFiles(dt.files);
    });
  }

  // Best effort: IndexedDB writes are async, so this only helps when the
  // browser grants us a moment; the 1.5 s periodic flush is the real one.
  let flushTimer = 0;
  function flushSoon() {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(function () {
      if (kernel && kernel.flushPersist) kernel.flushPersist();
    }, 400);
  }
  window.addEventListener('pagehide', function () {
    if (kernel && kernel.flushPersist) kernel.flushPersist();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden' && kernel && kernel.flushPersist)
      kernel.flushPersist();
  });

  // BrowserFS 0.5 throws inside its synchronous XHR layer when a stat()
  // probes a path that only exists in the writable overlay (404 from the
  // read-only tree, then it writes -1 into a byte buffer).  The stat has
  // already failed by then and callers handle it, so the uncaught error is
  // pure noise -- but it fires on every tree refresh, so swallow exactly
  // that one.
  window.addEventListener('error', function (ev) {
    const msg = (ev && ev.message) || '';
    if (/value is out of bounds/.test(msg) && /kernel\.js/.test((ev && ev.filename) || ''))
      ev.preventDefault();
  });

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
          if (expanded.has(n.path)) expanded.delete(n.path);
          else expanded.add(n.path);
          saveTreeState();
          lastTreeSignature = '';   // force re-render
          renderTree();
          return;
        }
        // clicking a file types its path into the shell prompt
        if (kernel && inputReady) {
          kernel.input(n.path + ' ');
          term.focus();
        }
      });
      frag.appendChild(row);
    }
    treeListEl.replaceChildren(frag);
  }

  function setTreeVisible(on) {
    treeVisible = on;
    treeEl.classList.toggle('open', on);
    treeBtn.style.background = on ? '#353d42' : '';
    try { localStorage.setItem('browsix.treeOpen', on ? '1' : '0'); } catch (e) {}
    // the terminal got narrower/wider
    setTimeout(function () {
      fit.fit();
      if (kernel) kernel.resizeTerminal(term.cols, term.rows);
    }, 140);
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

  function startShell() {
    kernel.attachTerminal({
      rows: term.rows,
      cols: term.cols,
      // processes -> screen
      onWrite: function (data) {
        if (!inputReady) {
          inputReady = true;
          if (pendingInput) {
            const buffered = pendingInput;
            pendingInput = '';
            kernel.input(buffered);
          }
        }
        term.write(data);
      },
    });

    // keyboard -> process (the kernel's line discipline handles
    // echo, backspace, ^C, ^D and line buffering)
    term.onData(function (data) {
      if (!inputReady) {
        pendingInput += data;
        return;
      }
      kernel.input(data);
    });

    term.onResize(function (size) {
      kernel.resizeTerminal(size.cols, size.rows);
    });

    // clear and show the boot banner
    term.reset();
    term.write('\x1b[1;32mBrowsix\x1b[0m — POSIX in your browser\r\n');
    term.write('内核已启动，文件系统已挂载。\r\n\r\n');

    // the terminal is fed its input from the kernel, so dash sees a
    // real controlling terminal and comes up in interactive mode
    startShellProcess();
  }

  function startShellProcess() {
    shellPid = 0;
    kernel.systemTty('/bin/sh -i', function (pid, code) {
      shellPid = 0;
      if (code === 0) {
        setStatus('', '会话已结束');
        term.write('\r\n\x1b[33m[session ended — 点击「重启」开始新会话]\x1b[0m\r\n');
        return;
      }
      // killed (signal, wedged runtime, worker crash): bring the
      // session back rather than leaving a dead terminal behind
      setStatus('err', 'shell 异常退出（code ' + code + '），正在恢复…');
      term.write('\r\n\x1b[31m[shell exited: ' + code + ' — 正在重启会话]\x1b[0m\r\n');
      setTimeout(function () {
        if (!kernel) return;
        setStatus('on', '已恢复 — 浏览器内的 POSIX 环境');
        startShellProcess();
      }, 300);
    });
  }

  const clearBtn = document.getElementById('btn-clear');
  if (clearBtn) clearBtn.addEventListener('click', function () {
    if (!kernel || !kernel.clearPersisted) return;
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

  window.addEventListener('resize', function () {
    fit.fit();
    if (kernel) kernel.resizeTerminal(term.cols, term.rows);
  });

  term.focus();
  boot();
})();
