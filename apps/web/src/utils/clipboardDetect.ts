import type { CalcResult } from '@poe2-planner/shared';

export type ClipboardKind =
  | 'pob_code'
  | 'pob_url'
  | 'pob_xml'
  | 'build_json'
  | 'game_item'
  | 'none';

export interface DetectedClipboardPayload {
  kind: ClipboardKind;
  rawText: string;
  summary: string;
  fingerprint: string;
}

const MAX_CLIPBOARD_LENGTH = 500_000;
const OWN_SHARE_URL_RE = /^https?:\/\/[^/]+\/s\/[A-Za-z0-9]{6,12}\/?$/i;
const ITEM_CLASS_RE = /(物品種類|物品种类|Item Class)\s*[:：]/i;
const ITEM_RARITY_RE = /(稀有度|Rarity)\s*[:：]/i;
const POB_URL_RE =
  /^https?:\/\/(?:www\.)?(?:pobb\.in\/[A-Za-z0-9_-]+|poe2db\.tw\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?pob\/[A-Za-z0-9_-]+)/i;
const BASE64_URL_RE = /^[A-Za-z0-9+/_=-]+$/;

/**
 * 为剪贴板文本生成稳定指纹，用于去重与屏蔽本页自行导出的内容
 */
export function computeClipboardFingerprint(text: string): string {
  const normalized = text.trim();
  const len = normalized.length;
  const head = normalized.slice(0, 16);
  const tail = len > 16 ? normalized.slice(-16) : normalized;
  let hash = 0x811c9dc5;
  for (let i = 0; i < len; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const fnv1aHex = (hash >>> 0).toString(16).padStart(8, '0');
  return `${len}:${head}:${tail}:${fnv1aHex}`;
}

/**
 * 从游戏内复制的装备文本中提取名称与底材标题
 */
export function extractGameItemTitle(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const rarityIdx = lines.findIndex((line) => ITEM_RARITY_RE.test(line));
  if (rarityIdx === -1) {
    return '未命名装备';
  }
  const parts: string[] = [];
  for (let i = rarityIdx + 1; i < lines.length && parts.length < 2; i++) {
    if (lines[i].startsWith('--------')) {
      break;
    }
    parts.push(lines[i]);
  }
  return parts.length > 0 ? parts.join(' · ') : '未命名装备';
}

/**
 * 识别剪贴板文本类型（PoB2 分享码 / 构筑链接 / XML / .build JSON / 游戏内装备）
 */
export function detectClipboardPayload(rawText: string): DetectedClipboardPayload {
  const trimmed = rawText.trim();
  const fingerprint = computeClipboardFingerprint(trimmed);
  const empty: DetectedClipboardPayload = {
    kind: 'none',
    rawText: trimmed,
    summary: '',
    fingerprint
  };

  if (!trimmed || trimmed.length > MAX_CLIPBOARD_LENGTH) {
    return empty;
  }

  // 屏蔽本工具自身生成的 /s/<code8> 分享短链
  if (OWN_SHARE_URL_RE.test(trimmed)) {
    return empty;
  }

  // 游戏内 Ctrl+C 复制的装备说明（兼容繁中 / 简中 / 英文）
  const nonEmptyLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (
    trimmed.length >= 30 &&
    trimmed.length <= 8000 &&
    nonEmptyLines.length >= 3 &&
    (ITEM_CLASS_RE.test(trimmed) ||
      (ITEM_RARITY_RE.test(trimmed) && trimmed.includes('--------')))
  ) {
    return {
      kind: 'game_item',
      rawText: trimmed,
      summary: extractGameItemTitle(trimmed),
      fingerprint
    };
  }

  // 外部构筑短链（pobb.in / poe2db.tw）
  if (POB_URL_RE.test(trimmed)) {
    return {
      kind: 'pob_url',
      rawText: trimmed,
      summary: trimmed.length > 56 ? `${trimmed.slice(0, 56)}...` : trimmed,
      fingerprint
    };
  }

  // PoB / PoB2 XML 文本
  if (trimmed.includes('<PathOfBuilding')) {
    return {
      kind: 'pob_xml',
      rawText: trimmed,
      summary: `PoB2 XML (${trimmed.length.toLocaleString('en-US')} 字符)`,
      fingerprint
    };
  }

  // 游戏原生 .build JSON 文件内容
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const hasBuildKey =
          'nodes' in parsed ||
          'passiveSkillTree' in parsed ||
          'passive_nodes' in parsed ||
          'class' in parsed ||
          'className' in parsed;
        if (hasBuildKey) {
          const rawName =
            typeof parsed.name === 'string' && parsed.name.trim()
              ? parsed.name.trim()
              : '';
          return {
            kind: 'build_json',
            rawText: trimmed,
            summary: rawName ? `.build 构筑 · ${rawName}` : '.build 构筑 JSON',
            fingerprint
          };
        }
      }
    } catch {
      // 非合法 JSON，继续走后续判断
    }
  }

  // PoB2 zlib + Base64 分享码
  const compact = trimmed.replace(/\s+/g, '');
  if (
    compact.length >= 80 &&
    BASE64_URL_RE.test(compact) &&
    (compact.startsWith('eJ') || compact.startsWith('eN') || compact.startsWith('eA'))
  ) {
    return {
      kind: 'pob_code',
      rawText: compact,
      summary: `PoB2 分享码 (${compact.length.toLocaleString('en-US')} 字符)`,
      fingerprint
    };
  }

  return empty;
}

export function isBuildPayloadKind(kind: ClipboardKind): boolean {
  return (
    kind === 'pob_code' ||
    kind === 'pob_url' ||
    kind === 'pob_xml' ||
    kind === 'build_json'
  );
}

/**
 * 计算两次构筑结果之间的综合 DPS / 有效生命 (EHP) 变化摘要
 */
export function formatCalcDiffSummary(
  prev: CalcResult | null,
  next: CalcResult
): string {
  if (!prev?.ok || !next.ok) return '';

  const prevDps = prev.offence.combinedDps || prev.offence.totalDps;
  const nextDps = next.offence.combinedDps || next.offence.totalDps;
  const dpsDiff = nextDps - prevDps;

  const prevEhp = prev.defence.effectiveHitPool;
  const nextEhp = next.defence.effectiveHitPool;
  const ehpDiff = nextEhp - prevEhp;

  const parts: string[] = [];
  if (Math.abs(dpsDiff) >= 1) {
    const sign = dpsDiff > 0 ? '+' : '';
    const pct = prevDps > 0 ? ` (${sign}${((dpsDiff / prevDps) * 100).toFixed(1)}%)` : '';
    parts.push(`DPS ${sign}${Math.round(dpsDiff).toLocaleString('en-US')}${pct}`);
  }
  if (Math.abs(ehpDiff) >= 1) {
    const sign = ehpDiff > 0 ? '+' : '';
    const pct = prevEhp > 0 ? ` (${sign}${((ehpDiff / prevEhp) * 100).toFixed(1)}%)` : '';
    parts.push(`EHP ${sign}${Math.round(ehpDiff).toLocaleString('en-US')}${pct}`);
  }
  return parts.join(' · ');
}
