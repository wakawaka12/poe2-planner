import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import {
  decodePobCode as forgeDecodePobCode,
  deriveBuildFilename,
  emitBuildFile,
  mapPobToBuild,
  parsePobXml,
  type AscendancyLookup,
  type BuildFile,
  type MapWarning,
  type PassiveLookup
} from '@poe2-build-forge/core';
import { validate, type ValidationResult } from '@poe2-build-forge/schema';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FORGE_DATA_DIR = join(
  __dirname,
  '..',
  '..',
  '..',
  'vendor',
  'poe2-build-forge',
  'packages',
  'core',
  'data',
  'pruned'
);

export interface BuildConversionResult {
  build: BuildFile;
  content: string;
  filename: string;
  validation: ValidationResult;
  warnings: MapWarning[];
}

let cachedLookups: { passives: PassiveLookup; ascendancies: AscendancyLookup } | null = null;

function getLookups(): { passives: PassiveLookup; ascendancies: AscendancyLookup } {
  if (!cachedLookups) {
    const passives = JSON.parse(
      readFileSync(join(FORGE_DATA_DIR, 'passives_default.json'), 'utf8')
    ) as PassiveLookup;
    const ascendancies = JSON.parse(
      readFileSync(join(FORGE_DATA_DIR, 'ascendancies.json'), 'utf8')
    ) as AscendancyLookup;
    cachedLookups = { passives, ascendancies };
  }
  return cachedLookups;
}

/**
 * 将 PoB2 分享码（URL-safe Base64 + zlib）解码为标准 XML
 */
export function decodePobCodeToXml(code: string): string {
  return forgeDecodePobCode(code.trim());
}

/**
 * 将标准 PoB2 XML 编码为 PoB2 分享码（zlib + URL-safe Base64）
 */
export function encodePobXmlToCode(xml: string): string {
  const compressed = deflateSync(Buffer.from(xml, 'utf8'));
  return compressed
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * 兼容外部短链（pobb.in / poe2db.tw）或直接传入 XML / PoB2 分享码，统一解析出 XML
 */
export async function resolveInputToXml(input: string): Promise<string> {
  const trimmed = input.trim();
  if (trimmed.startsWith('<')) {
    return trimmed;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    let rawUrl = trimmed;
    if (url.hostname.includes('pobb.in')) {
      const id = url.pathname.replace(/^\/+/, '').split('/')[0];
      rawUrl = `https://pobb.in/${id}/raw`;
    } else if (url.hostname.includes('poe2db.tw')) {
      const parts = url.pathname.split('/').filter(Boolean);
      const id = parts[parts.length - 1];
      rawUrl = `https://poe2db.tw/pob/${id}/raw`;
    }

    const res = await fetch(rawUrl, {
      headers: {
        'User-Agent': 'poe2-planner/0.1 (build-importer)'
      }
    });
    if (!res.ok) {
      throw new Error(`拉取外部构筑链接失败 (${res.status}): ${rawUrl}`);
    }
    const body = (await res.text()).trim();
    return body.startsWith('<') ? body : decodePobCodeToXml(body);
  }

  // 直接按 PoB2 分享码解码，并在异常时尝试原样 zlib 解压兜底
  try {
    return decodePobCodeToXml(trimmed);
  } catch {
    const base64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    return inflateSync(Buffer.from(base64, 'base64')).toString('utf8');
  }
}

/**
 * 将 PoB2 XML 或分享码转换为官方游戏内置 `.build` 文件并执行 JSON Schema 校验
 */
export function convertPobToBuildFile(
  xmlOrCode: string,
  options?: { name?: string; description?: string }
): BuildConversionResult {
  const trimmed = xmlOrCode.trim();
  const xml = trimmed.startsWith('<') ? trimmed : decodePobCodeToXml(trimmed);
  const pob = parsePobXml(xml);
  const lookups = getLookups();

  const { build, warnings } = mapPobToBuild(pob, {
    passives: lookups.passives,
    ascendancies: lookups.ascendancies,
    name: options?.name,
    description: options?.description
  });

  const { content } = emitBuildFile(build);
  const filename = deriveBuildFilename(build);
  const validation = validate(JSON.parse(content));

  return {
    build,
    content,
    filename,
    validation,
    warnings
  };
}
