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
