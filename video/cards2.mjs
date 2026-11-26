// Cards for the kinetic cut: cold open, three stat cards, tension card,
// quote, plus a flash frame.  Same visual language as cards.mjs.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, 'cards');

const SHARED = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 1920px; height: 1080px; overflow: hidden; background: #0b0e10; }
  body { color: #e8eef2; font-family: 'Noto Sans CJK SC', ui-monospace, monospace;
         -webkit-font-smoothing: antialiased; }
  .bg { position: absolute; inset: 0;
    background:
      radial-gradient(900px 620px at 18% 12%, rgba(155,124,255,.20), transparent 62%),
      radial-gradient(760px 520px at 88% 94%, rgba(79,190,150,.09), transparent 65%),
      #0b0e10; }
  .grid { position: absolute; inset: 0; opacity: .05;
    background-image: linear-gradient(to right, #fff 1px, transparent 1px),
                      linear-gradient(to bottom, #fff 1px, transparent 1px);
    background-size: 80px 80px; }
  .vig { position: absolute; inset: 0; box-shadow: inset 0 0 260px 80px rgba(0,0,0,.85); }
  .mono { font-family: ui-monospace, Menlo, Consolas, monospace; }
  .accent { color: #b79cff; }
  .tag { position: absolute; left: 132px; top: 96px; font-size: 20px;
         letter-spacing: .34em; color: #6f7c83; }
  .num { position: absolute; left: 126px; top: 300px; font-size: 260px; font-weight: 700;
         line-height: .9; color: #f2f6f8; letter-spacing: -.01em; }
  .num small { font-size: 110px; letter-spacing: .02em; }
  .label { position: absolute; left: 134px; top: 640px; font-size: 46px; color: #cfdae2; }
  .sub { position: absolute; left: 136px; top: 716px; font-size: 28px; color: #8b9aa5; }
  .rule { position: absolute; left: 134px; top: 592px; width: 120px; height: 3px;
          background: linear-gradient(90deg,#b79cff,rgba(183,156,255,0)); }
`;

function page(body, extra = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${SHARED}${extra}</style></head>
  <body>${body}</body></html>`;
}

const cards = {
  cold: page(`
    <div style="position:absolute;inset:0;background:#06080a"></div>
    <div class="mono" style="position:absolute;left:150px;top:470px;font-size:44px;color:#b9c7cf">
      <span class="accent">&gt;</span> dsix boot
    </div>
    <div class="mono" style="position:absolute;left:150px;top:540px;font-size:22px;color:#4f5c64">
      loading kernel.js · fs.data · tty
    </div>`),

  stat1: page(`
    <div class="bg"></div><div class="grid"></div><div class="vig"></div>
    <div class="tag">01 / 开机</div>
    <div class="num">1<small> 秒</small></div>
    <div class="rule"></div>
    <div class="label">没有系统镜像，没有启动盘</div>
    <div class="sub">内核是 JavaScript，文件系统是一个 7 MB 的 ZIP</div>`),

  stat2: page(`
    <div class="bg"></div><div class="grid"></div><div class="vig"></div>
    <div class="tag">02 / 体积</div>
    <div class="num">7<small> MB</small></div>
    <div class="rule"></div>
    <div class="label">整个系统只有一个文件那么大</div>
    <div class="sub">内核 · shell · 编辑器 · 156 个命令</div>`),

  tension: page(`
    <div style="position:absolute;inset:0;background:#06080a"></div>
    <div style="position:absolute;left:0;right:0;top:470px;text-align:center;
                font-size:78px;color:#f2f6f8;letter-spacing:.04em">不是虚拟机。</div>`),

  stat3: page(`
    <div class="bg"></div><div class="grid"></div><div class="vig"></div>
    <div class="tag">03 / 命令</div>
    <div class="num">156</div>
    <div class="rule"></div>
    <div class="label">个命令，JS 与 wasm 各一套</div>
    <div class="sub">grep · sed · awk · tar · vi · cc</div>`),

  stat4: page(`
    <div class="bg"></div><div class="grid"></div><div class="vig"></div>
    <div class="tag">04 / 测试</div>
    <div class="num">25</div>
    <div class="rule"></div>
    <div class="label">套浏览器测试，全部通过</div>
    <div class="sub">登录 · 管道 · 作业控制 · 编辑器 · 中文 · 归档</div>`),

  quote: page(`
    <div class="bg"></div><div class="grid"></div><div class="vig"></div>
    <div style="position:absolute;left:0;right:0;top:430px;text-align:center;
                font-size:66px;color:#e8eef2;line-height:1.5">
      它现在就在<br><span class="accent">你的浏览器里。</span></div>`),

  end: '',
};

const browser = await chromium.launch();
const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
for (const [name, html] of Object.entries(cards)) {
  if (!html) continue;
  await p.setContent(html, { waitUntil: 'load' });
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(out, name + '.png') });
  console.log('card:', name);
}
// white flash frame
await p.setContent('<body style="margin:0;background:#fff;width:1920px;height:1080px"></body>');
await p.screenshot({ path: path.join(out, 'flash.png') });
console.log('card: flash');
await browser.close();
