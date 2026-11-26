// Render the title and end cards as 1920x1080 PNGs with Chromium.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let REV = 'local';
try { REV = execSync('git -C ' + here + ' rev-parse --short HEAD').toString().trim(); } catch (e) {}
const out = path.resolve(here, 'cards');

const SHARED = `
  @font-face { font-family: 'CJK'; src: local('Noto Sans CJK SC'); }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 1920px; height: 1080px; overflow: hidden; }
  body {
    background: #0b0e10;
    color: #e8eef2;
    font-family: 'CJK', 'Noto Sans CJK SC', ui-monospace, monospace;
    -webkit-font-smoothing: antialiased;
  }
  .bg {
    position: absolute; inset: 0;
    background:
      radial-gradient(900px 620px at 16% 8%, rgba(155,124,255,.20), transparent 62%),
      radial-gradient(760px 520px at 92% 96%, rgba(79,190,150,.10), transparent 65%),
      #0b0e10;
  }
  .grid {
    position: absolute; inset: 0; opacity: .05;
    background-image:
      linear-gradient(to right, #ffffff 1px, transparent 1px),
      linear-gradient(to bottom, #ffffff 1px, transparent 1px);
    background-size: 80px 80px;
  }
  .vignette { position: absolute; inset: 0; box-shadow: inset 0 0 260px 80px rgba(0,0,0,.85); }
  .term {
    position: absolute; left: 1030px; top: 196px; width: 742px;
    background: #0e1214; border: 1px solid #262e33; border-radius: 12px;
    box-shadow: 0 40px 120px rgba(0,0,0,.65), 0 0 0 1px rgba(183,156,255,.06);
    overflow: hidden;
  }
  .term .bar {
    display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 16px;
    background: #131a1d; border-bottom: 1px solid #232b2f;
  }
  .term .bar i { width: 11px; height: 11px; border-radius: 50%; background: #2f3a3f; display: block; }
  .term .bar i:nth-child(1) { background: #d9646c; }
  .term .bar i:nth-child(2) { background: #d9b45f; }
  .term .bar i:nth-child(3) { background: #5fbf7f; }
  .term .bar span { margin-left: 10px; font-size: 17px; color: #6f7c83; letter-spacing: .06em; }
  .term pre {
    margin: 0; padding: 26px 28px 32px;
    font-family: ui-monospace, Menlo, Consolas, monospace;
    font-size: 22px; line-height: 1.62; color: #c3cdd4; white-space: pre;
  }
  .term .g { color: #7ec699; }
  .term .p { color: #b79cff; }
  .term .d { color: #6f7c83; }
  .term .cursor { color: #b79cff; }
`;

function titleCard() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${SHARED}
    .wrap { position: absolute; left: 148px; top: 300px; }
    .word {
      font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
      font-size: 196px; font-weight: 700; letter-spacing: .06em;
      line-height: .95; color: #f2f6f8;
      text-shadow: 0 0 70px rgba(155,124,255,.35);
    }
    .ver {
      margin-top: 26px;
      font-family: ui-monospace, Menlo, monospace;
      font-size: 40px; letter-spacing: .28em; color: #b79cff;
    }
    .zh { margin-top: 66px; font-size: 46px; color: #dfe8ee; letter-spacing: .04em; }
    .sub { margin-top: 18px; font-size: 30px; color: #8b9aa5; letter-spacing: .02em; }
    .foot {
      position: absolute; left: 152px; bottom: 116px;
      font-size: 22px; color: #61707a; letter-spacing: .12em;
    }
    .rule {
      position: absolute; left: 150px; top: 236px; width: 132px; height: 3px;
      background: linear-gradient(90deg, #b79cff, rgba(183,156,255,0));
    }
  </style></head><body>
    <div class="bg"></div><div class="grid"></div><div class="vignette"></div>
    <div class="rule"></div>
    <div class="wrap">
      <div class="word">DSIX</div>
      <div class="ver">1.0 &nbsp;AMETHYST</div>
      <div class="zh">浏览器里的 POSIX 系统</div>
      <div class="sub">不是虚拟机，没有系统镜像。</div>
    </div>
    <div class="foot">内核 · SHELL · 编辑器 · 工具链 &nbsp;／&nbsp; 每个进程一个 WEB WORKER</div>
    <div class="term">
      <div class="bar"><i></i><i></i><i></i><span>tty1 — DSIX</span></div>
      <pre><span class="g">$</span> uname -a
DSIX browsix 1.0-amethyst-${REV} <span class="d">…</span> wasm/js DSIX
<span class="g">$</span> neofetch
<span class="p">OS</span>: DSIX 1.0 (Amethyst)
<span class="p">Shell</span>: /bin/sh (dash)
<span class="p">Packages</span>: 156 (commands in /usr/bin)
<span class="g">$</span> <span class="cursor">█</span></pre>
    </div>
  </body></html>`;
}

function endCard() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${SHARED}
    .wrap { position: absolute; left: 148px; top: 330px; }
    .word {
      font-family: ui-monospace, Menlo, monospace;
      font-size: 104px; font-weight: 700; letter-spacing: .05em; color: #f2f6f8;
    }
    .ver { margin-top: 18px; font-size: 34px; letter-spacing: .22em; color: #b79cff; }
    .line { margin-top: 70px; font-size: 36px; color: #cfdae2; }
    .urls { margin-top: 60px; font-family: ui-monospace, Menlo, monospace; font-size: 30px; line-height: 1.85; color: #8fd2b6; }
    .ghost {
      position: absolute; right: -150px; top: 430px;
      font-family: ui-monospace, Menlo, monospace; font-size: 168px; font-weight: 700;
      letter-spacing: .08em; color: rgba(183,156,255,.07); transform: rotate(90deg); transform-origin: right top;
    }
    .urls span { color: #61707a; }
    .rule { position: absolute; left: 150px; top: 268px; width: 132px; height: 3px;
            background: linear-gradient(90deg, #b79cff, rgba(183,156,255,0)); }
  </style></head><body>
    <div class="bg"></div><div class="grid"></div><div class="vignette"></div>
    <div class="rule"></div>
    <div class="ghost">AMETHYST</div>
    <div class="wrap">
      <div class="word">DSIX 1.0</div>
      <div class="ver">AMETHYST</div>
      <div class="line">不是虚拟机，没有系统镜像。</div>
      <div class="urls">br.dhihwi1923.qzz.io<br><span>github.com/</span>dhihwi1923/browsix-reborn</div>
    </div>
  </body></html>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
function bgCard() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${SHARED}</style></head>
  <body><div class="bg"></div><div class="grid"></div><div class="vignette"></div></body></html>`;
}

for (const [name, html] of [['title', titleCard()], ['end', endCard()], ['bg', bgCard()]]) {
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(out, name + '.png') });
  console.log('card:', name);
}
await browser.close();
