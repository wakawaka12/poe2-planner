import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const TREE_10_JSON = join(ROOT, 'data', 'assets', 'tree-1_0.json');
const TREE_10_WEBP = join(ROOT, 'vendor', 'PathOfBuilding-PoE2', 'src', 'TreeData', '1_0', 'skills.webp');
const TREE_DIR = join(ROOT, 'vendor', 'PathOfBuilding-PoE2', 'src', 'TreeData', '0_5');
const OUT_DIR = join(ROOT, 'data', 'assets');
const FFMPEG_SSH_HOST = process.env.FFMPEG_SSH_HOST || 'my-vps';

const TILE_SIZE = 64;
const ATLAS_COLS = 24;

interface ParsedDds {
  width: number;
  height: number;
  mipCount: number;
  arraySize: number;
  sliceBytes: number;
  dataStart: number;
  buf: Buffer;
}

function parseBc1Dds(buf: Buffer): ParsedDds {
  const magic = buf.subarray(0, 4).toString('ascii');
  if (magic !== 'DDS ') {
    throw new Error(`Invalid DDS magic: ${magic}`);
  }
  const height = buf.readUInt32LE(12);
  const width = buf.readUInt32LE(16);
  const mipCount = Math.max(1, buf.readUInt32LE(28));
  const fourCC = buf.subarray(84, 88).toString('ascii');
  if (fourCC !== 'DX10') {
    throw new Error(`Unexpected DDS FourCC: ${fourCC}`);
  }
  const dxgiFormat = buf.readUInt32LE(128);
  if (dxgiFormat !== 71) {
    throw new Error(`Unsupported DXGI format (expected 71/BC1): ${dxgiFormat}`);
  }
  const arraySize = Math.max(1, buf.readUInt32LE(140));
  const dataStart = 148;

  let sliceBytes = 0;
  let mw = width;
  let mh = height;
  for (let m = 0; m < mipCount; m++) {
    const bw = Math.max(1, Math.ceil(mw / 4));
    const bh = Math.max(1, Math.ceil(mh / 4));
    sliceBytes += bw * bh * 8;
    mw = Math.max(1, mw >> 1);
    mh = Math.max(1, mh >> 1);
  }

  return { width, height, mipCount, arraySize, sliceBytes, dataStart, buf };
}

function rgb565ToRgba(c: number): [number, number, number] {
  const r5 = (c >> 11) & 0x1f;
  const g6 = (c >> 5) & 0x3f;
  const b5 = c & 0x1f;
  return [
    (r5 << 3) | (r5 >> 2),
    (g6 << 2) | (g6 >> 4),
    (b5 << 3) | (b5 >> 2)
  ];
}

function decodeBc1Mip0(dds: ParsedDds, layer1Based: number): Uint8Array {
  const { width, height, sliceBytes, dataStart, buf } = dds;
  const rgba = new Uint8Array(width * height * 4);
  const offsetBase = dataStart + (layer1Based - 1) * sliceBytes;
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));

  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      const blkOff = offsetBase + (by * blocksX + bx) * 8;
      if (blkOff + 8 > buf.length) continue;

      const c0 = buf.readUInt16LE(blkOff);
      const c1 = buf.readUInt16LE(blkOff + 2);
      const bits = buf.readUInt32LE(blkOff + 4);

      const [r0, g0, b0] = rgb565ToRgba(c0);
      const [r1, g1, b1] = rgb565ToRgba(c1);

      const palette: Array<[number, number, number, number]> = [
        [r0, g0, b0, 255],
        [r1, g1, b1, 255],
        [0, 0, 0, 255],
        [0, 0, 0, 255]
      ];

      if (c0 > c1) {
        palette[2] = [
          Math.round((2 * r0 + r1) / 3),
          Math.round((2 * g0 + g1) / 3),
          Math.round((2 * b0 + b1) / 3),
          255
        ];
        palette[3] = [
          Math.round((r0 + 2 * r1) / 3),
          Math.round((g0 + 2 * g1) / 3),
          Math.round((b0 + 2 * b1) / 3),
          255
        ];
      } else {
        palette[2] = [(r0 + r1) >> 1, (g0 + g1) >> 1, (b0 + b1) >> 1, 255];
        palette[3] = [0, 0, 0, 0];
      }

      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const code = (bits >> ((py * 4 + px) * 2)) & 0x3;
          const [r, g, b, a] = palette[code];
          const dst = (y * width + x) * 4;
          rgba[dst] = r;
          rgba[dst + 1] = g;
          rgba[dst + 2] = b;
          rgba[dst + 3] = a;
        }
      }
    }
  }
  return rgba;
}

function resampleBilinearToTile(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  tileSize: number
): Uint8Array {
  if (srcW === tileSize && srcH === tileSize) {
    return src;
  }
  const dst = new Uint8Array(tileSize * tileSize * 4);
  const scaleX = srcW / tileSize;
  const scaleY = srcH / tileSize;

  for (let dy = 0; dy < tileSize; dy++) {
    const sy = Math.min(srcH - 1, Math.max(0, (dy + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;

    for (let dx = 0; dx < tileSize; dx++) {
      const sx = Math.min(srcW - 1, Math.max(0, (dx + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const outIdx = (dy * tileSize + dx) * 4;
      for (let c = 0; c < 4; c++) {
        dst[outIdx + c] = Math.round(
          src[i00 + c] * w00 +
            src[i10 + c] * w10 +
            src[i01 + c] * w01 +
            src[i11 + c] * w11
        );
      }
    }
  }
  return dst;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(rgba: Uint8Array, width: number, height: number): Buffer {
  const stride = width * 4;
  const rawScanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstRowStart = y * (stride + 1);
    rawScanlines[dstRowStart] = 0; // filter type 0 (None)
    rawScanlines.set(rgba.subarray(y * stride, (y + 1) * stride), dstRowStart + 1);
  }

  const compressed = zlib.deflateSync(rawScanlines, { level: 6 });

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0))
  ]);
}

async function buildAtlasForVariant(
  prefix: 'skills_' | 'skills-disabled_',
  ddsCoords: Record<string, Record<string, number>>,
  orderedIconPaths: string[]
): Promise<{ png: Buffer; width: number; height: number }> {
  const files = Object.keys(ddsCoords).filter((k) => k.startsWith(prefix)).sort();
  const lookup = new Map<string, { file: string; layer: number }>();
  for (const f of files) {
    for (const [iconPath, layer] of Object.entries(ddsCoords[f])) {
      lookup.set(iconPath, { file: f, layer });
    }
  }

  const parsedDdsMap = new Map<string, ParsedDds>();
  for (const f of files) {
    const zstBuf = await readFile(join(TREE_DIR, f));
    const ddsBuf = zlib.zstdDecompressSync(zstBuf);
    parsedDdsMap.set(f, parseBc1Dds(ddsBuf));
  }

  const rows = Math.ceil(orderedIconPaths.length / ATLAS_COLS);
  const atlasW = ATLAS_COLS * TILE_SIZE;
  const atlasH = rows * TILE_SIZE;
  const atlasRgba = new Uint8Array(atlasW * atlasH * 4);

  for (let idx = 0; idx < orderedIconPaths.length; idx++) {
    const iconPath = orderedIconPaths[idx];
    const hit = lookup.get(iconPath);
    if (!hit) continue;
    const dds = parsedDdsMap.get(hit.file);
    if (!dds) continue;

    const mipRgba = decodeBc1Mip0(dds, hit.layer);
    const tileRgba = resampleBilinearToTile(mipRgba, dds.width, dds.height, TILE_SIZE);

    const col = idx % ATLAS_COLS;
    const row = Math.floor(idx / ATLAS_COLS);
    const baseDstX = col * TILE_SIZE;
    const baseDstY = row * TILE_SIZE;

    for (let y = 0; y < TILE_SIZE; y++) {
      const srcStart = y * TILE_SIZE * 4;
      const dstStart = ((baseDstY + y) * atlasW + baseDstX) * 4;
      atlasRgba.set(tileRgba.subarray(srcStart, srcStart + TILE_SIZE * 4), dstStart);
    }
  }

  return {
    png: encodeRgbaToPng(atlasRgba, atlasW, atlasH),
    width: atlasW,
    height: atlasH
  };
}

function cropSpriteRect(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  rect: { x: number; y: number; w: number; h: number }
): Uint8Array {
  const w = Math.max(1, Math.min(rect.w, srcW - rect.x));
  const h = Math.max(1, Math.min(rect.h, srcH - rect.y));
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const srcStart = ((rect.y + row) * srcW + rect.x) * 4;
    const dstStart = row * w * 4;
    out.set(src.subarray(srcStart, srcStart + w * 4), dstStart);
  }
  return out;
}

function makeDisabledTile(tile: Uint8Array): Uint8Array {
  const out = new Uint8Array(tile.length);
  for (let i = 0; i < tile.length; i += 4) {
    const luma = 0.299 * tile[i] + 0.587 * tile[i + 1] + 0.114 * tile[i + 2];
    const v = Math.round(luma * 0.55);
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = tile[i + 3];
  }
  return out;
}

function decodeWebpViaSsh(webpBuf: Buffer): { rgba: Uint8Array; width: number; height: number } {
  const probeRaw = execFileSync(
    'ssh',
    [
      FFMPEG_SSH_HOST,
      'ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of json -'
    ],
    { input: webpBuf, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }
  );
  const probe = JSON.parse(probeRaw) as { streams?: Array<{ width: number; height: number }> };
  const width = probe.streams?.[0]?.width;
  const height = probe.streams?.[0]?.height;
  if (!width || !height) {
    throw new Error(`ffprobe 无法解析 skills.webp 宽高: ${probeRaw}`);
  }
  const rawBuf = execFileSync(
    'ssh',
    [FFMPEG_SSH_HOST, 'ffmpeg -v error -i - -f rawvideo -pix_fmt rgba -'],
    { input: webpBuf, maxBuffer: width * height * 4 + 1024 * 1024 }
  );
  if (rawBuf.length !== width * height * 4) {
    throw new Error(`RGBA 字节数不符: expected ${width * height * 4}, got ${rawBuf.length}`);
  }
  return { rgba: new Uint8Array(rawBuf), width, height };
}

function encodeWebpViaSsh(pngBuf: Buffer): Buffer {
  return execFileSync(
    'ssh',
    [
      FFMPEG_SSH_HOST,
      'ffmpeg -v error -i - -f webp -c:v libwebp -quality 85 -compression_level 6 -'
    ],
    { input: pngBuf, maxBuffer: 16 * 1024 * 1024 }
  );
}

async function buildFrom10SpriteSheet() {
  const [treeRaw, webpBuf] = await Promise.all([
    readFile(TREE_10_JSON, 'utf8'),
    readFile(TREE_10_WEBP)
  ]);
  const tree = JSON.parse(treeRaw) as {
    spriteCoords?: Record<string, Record<string, { x: number; y: number; w: number; h: number }>>;
    nodes?: Record<string, { icon?: string }>;
  };
  const skillsCoords = tree.spriteCoords?.['skills.webp'];
  if (!skillsCoords) {
    throw new Error('data/assets/tree-1_0.json 缺少 spriteCoords["skills.webp"]');
  }

  const orderedIcons = Object.keys(skillsCoords).sort();
  const iconIndex: Record<string, number> = {};
  orderedIcons.forEach((p, idx) => {
    iconIndex[p] = idx;
  });

  // 统计是否有节点图标不在 skills.webp（正常只有空值或 ascendancy 背景节点）
  const missingNodeIcons = new Set<string>();
  for (const n of Object.values(tree.nodes ?? {})) {
    if (n?.icon && iconIndex[n.icon] === undefined) {
      missingNodeIcons.add(n.icon);
    }
  }
  if (missingNodeIcons.size > 0) {
    console.warn(`[build-tree-sprites] 注意：有 ${missingNodeIcons.size} 个非 skills.webp 图标:`, [...missingNodeIcons].slice(0, 5));
  }

  console.log(`[build-tree-sprites] 正在通过 ${FFMPEG_SSH_HOST} ffmpeg 解码 1_0/skills.webp (${orderedIcons.length} 个图标)...`);
  const sheet = decodeWebpViaSsh(webpBuf);

  const rows = Math.ceil(orderedIcons.length / ATLAS_COLS);
  const atlasW = ATLAS_COLS * TILE_SIZE;
  const atlasH = rows * TILE_SIZE;
  const activeRgba = new Uint8Array(atlasW * atlasH * 4);
  const disabledRgba = new Uint8Array(atlasW * atlasH * 4);

  for (let idx = 0; idx < orderedIcons.length; idx++) {
    const iconPath = orderedIcons[idx];
    const rect = skillsCoords[iconPath];
    const crop = cropSpriteRect(sheet.rgba, sheet.width, sheet.height, rect);
    const tile = resampleBilinearToTile(crop, rect.w, rect.h, TILE_SIZE);
    const dimTile = makeDisabledTile(tile);

    const col = idx % ATLAS_COLS;
    const row = Math.floor(idx / ATLAS_COLS);
    const baseDstX = col * TILE_SIZE;
    const baseDstY = row * TILE_SIZE;

    for (let y = 0; y < TILE_SIZE; y++) {
      const srcStart = y * TILE_SIZE * 4;
      const dstStart = ((baseDstY + y) * atlasW + baseDstX) * 4;
      activeRgba.set(tile.subarray(srcStart, srcStart + TILE_SIZE * 4), dstStart);
      disabledRgba.set(dimTile.subarray(srcStart, srcStart + TILE_SIZE * 4), dstStart);
    }
  }

  const activePng = encodeRgbaToPng(activeRgba, atlasW, atlasH);
  const disabledPng = encodeRgbaToPng(disabledRgba, atlasW, atlasH);
  const activeWebp = encodeWebpViaSsh(activePng);
  const disabledWebp = encodeWebpViaSsh(disabledPng);

  await Promise.all([
    writeFile(join(OUT_DIR, 'tree-icons-active.png'), activePng),
    writeFile(join(OUT_DIR, 'tree-icons-disabled.png'), disabledPng),
    writeFile(join(OUT_DIR, 'tree-icons-active.webp'), activeWebp),
    writeFile(join(OUT_DIR, 'tree-icons-disabled.webp'), disabledWebp),
    writeFile(
      join(OUT_DIR, 'tree-icons-index.json'),
      JSON.stringify({
        tileSize: TILE_SIZE,
        cols: ATLAS_COLS,
        width: atlasW,
        height: atlasH,
        count: orderedIcons.length,
        icons: iconIndex
      }),
      'utf8'
    )
  ]);

  console.log(
    `[build-tree-sprites] 1_0 图集生成完成: ${atlasW}x${atlasH} (${orderedIcons.length} 个图标), activePng=${(
      activePng.length /
      1024 /
      1024
    ).toFixed(2)} MB, activeWebp=${(activeWebp.length / 1024).toFixed(1)} KB, disabledWebp=${(
      disabledWebp.length / 1024
    ).toFixed(1)} KB`
  );
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const useLegacy05 = process.argv.includes('--legacy-0_5');
  if (!useLegacy05) {
    try {
      await readFile(TREE_10_WEBP);
      await buildFrom10SpriteSheet();
      return;
    } catch (err) {
      console.warn('[build-tree-sprites] 1_0 skills.webp 不可用，回退 0_5 dds 模式:', (err as Error).message);
    }
  }

  const treeRaw = await readFile(join(TREE_DIR, 'tree.json'), 'utf8');
  const tree = JSON.parse(treeRaw) as {
    ddsCoords: Record<string, Record<string, number>>;
  };

  const orderedIconSet = new Set<string>();
  for (const [file, coords] of Object.entries(tree.ddsCoords)) {
    if (!file.startsWith('skills_')) continue;
    for (const iconPath of Object.keys(coords)) {
      orderedIconSet.add(iconPath);
    }
  }
  const orderedIcons = [...orderedIconSet].sort();
  const iconIndex: Record<string, number> = {};
  orderedIcons.forEach((p, idx) => {
    iconIndex[p] = idx;
  });

  console.log(`[build-tree-sprites] 正在解码并打包 ${orderedIcons.length} 个 PoE2 天赋图标...`);
  const [activeAtlas, disabledAtlas] = await Promise.all([
    buildAtlasForVariant('skills_', tree.ddsCoords, orderedIcons),
    buildAtlasForVariant('skills-disabled_', tree.ddsCoords, orderedIcons)
  ]);

  await Promise.all([
    writeFile(join(OUT_DIR, 'tree-icons-active.png'), activeAtlas.png),
    writeFile(join(OUT_DIR, 'tree-icons-disabled.png'), disabledAtlas.png),
    writeFile(
      join(OUT_DIR, 'tree-icons-index.json'),
      JSON.stringify({
        tileSize: TILE_SIZE,
        cols: ATLAS_COLS,
        width: activeAtlas.width,
        height: activeAtlas.height,
        count: orderedIcons.length,
        icons: iconIndex
      }),
      'utf8'
    )
  ]);

  console.log(
    `[build-tree-sprites] 生成完成: ${activeAtlas.width}x${activeAtlas.height}, active=${(
      activeAtlas.png.length /
      1024 /
      1024
    ).toFixed(2)} MB, disabled=${(disabledAtlas.png.length / 1024 / 1024).toFixed(2)} MB`
  );
}

main().catch((err) => {
  console.error('[build-tree-sprites] 失败:', err);
  process.exit(1);
});
