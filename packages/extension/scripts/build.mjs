import { build as viteBuild } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const publicDir = path.join(rootDir, 'public');

/**
 * 纯 Node 内置 zlib 生成圆角蓝底白色 "{}" 风格 PNG 图标（无外部图形库依赖）
 */
function generatePngIcon(size) {
  const width = size;
  const height = size;
  const raw = Buffer.alloc((width * 4 + 1) * height);

  const radius = size * 0.22;
  const cx = size / 2;
  const cy = size / 2;

  function insideRoundedRect(x, y) {
    const rx = Math.max(0, Math.abs(x - cx) - (size / 2 - radius));
    const ry = Math.max(0, Math.abs(y - cy) - (size / 2 - radius));
    return rx * rx + ry * ry <= radius * radius;
  }

  function isGlyphPixel(nx, ny) {
    // 简约 "A" / 代码框图形：中间一个高亮白色接口卡片符号
    const inBox = nx >= 0.24 && nx <= 0.76 && ny >= 0.24 && ny <= 0.76;
    const isBorder =
      inBox &&
      (nx <= 0.32 || nx >= 0.68 || ny <= 0.32 || ny >= 0.68);
    const bar1 = nx >= 0.40 && nx <= 0.60 && ny >= 0.42 && ny <= 0.48;
    const bar2 = nx >= 0.40 && nx <= 0.56 && ny >= 0.54 && ny <= 0.60;
    return isBorder || bar1 || bar2;
  }

  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 4;
      if (!insideRoundedRect(x + 0.5, y + 0.5)) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }
      const nx = (x + 0.5) / width;
      const ny = (y + 0.5) / height;
      if (isGlyphPixel(nx, ny)) {
        raw[idx] = 255;
        raw[idx + 1] = 255;
        raw[idx + 2] = 255;
        raw[idx + 3] = 255;
      } else {
        // 渐变蓝紫底 (#2563EB -> #4F46E5)
        const t = (nx + ny) / 2;
        raw[idx] = Math.round(37 + (79 - 37) * t);
        raw[idx + 1] = Math.round(99 + (70 - 99) * t);
        raw[idx + 2] = Math.round(235 + (229 - 235) * t);
        raw[idx + 3] = 255;
      }
    }
  }

  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) {
        c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function makeChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function ensureIcons() {
  const iconsDir = path.join(publicDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const filePath = path.join(iconsDir, `icon${size}.png`);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, generatePngIcon(size));
    }
  }
}

async function run() {
  ensureIcons();
  fs.rmSync(distDir, { recursive: true, force: true });

  // 1. 构建 Side Panel React UI（并自动拷贝 public/manifest.json 与 icons）
  await viteBuild({
    root: rootDir,
    base: './',
    plugins: [react(), tailwindcss()],
    build: {
      outDir: distDir,
      emptyOutDir: true,
      rollupOptions: {
        input: {
          sidepanel: path.join(rootDir, 'sidepanel.html')
        }
      }
    }
  });

  // 2. 独立打包 MAIN Hook、ISOLATED Content Script 与 Background Service Worker
  const sharedBuildOpts = {
    bundle: true,
    minify: true,
    target: 'chrome116',
    logLevel: 'info'
  };

  await esbuild.build({
    ...sharedBuildOpts,
    entryPoints: [path.join(rootDir, 'src/hook/main-hook.ts')],
    outfile: path.join(distDir, 'hook.js'),
    format: 'iife'
  });

  await esbuild.build({
    ...sharedBuildOpts,
    entryPoints: [path.join(rootDir, 'src/content/bridge.ts')],
    outfile: path.join(distDir, 'content.js'),
    format: 'iife'
  });

  await esbuild.build({
    ...sharedBuildOpts,
    entryPoints: [path.join(rootDir, 'src/background/index.ts')],
    outfile: path.join(distDir, 'background.js'),
    format: 'esm'
  });

  console.log('\n[extension] Build completed:', distDir);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
