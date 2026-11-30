import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  lookupRuneIcon,
  translateNameEnToZhTw,
  translateStatEnToZhTw,
  type DictionaryIndex
} from '@poe2-planner/i18n-bridge';
import type { RuneMetaItem, RuneSlotModMeta } from '@poe2-planner/shared';

function translateModListWithMerge(
  lines: string[],
  bonded: boolean,
  dictIndex: DictionaryIndex
): Array<{ en: string; zhTw: string; translated: boolean; bonded?: boolean }> {
  const out: Array<{ en: string; zhTw: string; translated: boolean; bonded?: boolean }> = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    const res = translateStatEnToZhTw(cur, dictIndex);
    if (res.translated) {
      out.push({
        en: cur,
        zhTw: bonded ? `連結：${res.text}` : res.text,
        translated: true,
        ...(bonded ? { bonded: true } : {})
      });
      continue;
    }

    const next = lines[i + 1];
    if (next) {
      const merged = `${cur} ${next}`.replace(/\s+/g, ' ').trim();
      const mergedRes = translateStatEnToZhTw(merged, dictIndex);
      if (mergedRes.translated) {
        out.push({
          en: merged,
          zhTw: bonded ? `連結：${mergedRes.text}` : mergedRes.text,
          translated: true,
          ...(bonded ? { bonded: true } : {})
        });
        i += 1;
        continue;
      }
    }

    out.push({
      en: cur,
      zhTw: bonded ? `Bonded: ${cur}` : cur,
      translated: false,
      ...(bonded ? { bonded: true } : {})
    });
  }
  return out;
}

function unescapeLuaStr(raw: string): string {
  return raw
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\n/g, ' ')
    .replace(/\\\\/g, '\\')
    .trim();
}

export async function loadRunesMeta(
  repoRoot: string,
  dictIndex: DictionaryIndex
): Promise<RuneMetaItem[]> {
  const filePath = join(
    repoRoot,
    'vendor',
    'PathOfBuilding-PoE2',
    'src',
    'Data',
    'ModRunes.lua'
  );
  const raw = await readFile(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);

  const runes: RuneMetaItem[] = [];
  let currentRune: { name: string; slots: Record<string, RuneSlotModMeta>; mainType: string } | null =
    null;
  let currentSlot: {
    slot: string;
    type: string;
    limit?: number;
    levelReq?: number;
    canSocketInUniqueItems: boolean;
    canSocketInJewellery: boolean;
    rawLines: string[];
    bondedLines: string[];
  } | null = null;

  let slotDepth = 0;
  let inBonded = false;
  let bondedDepth = 0;
  let skipBlock = false;
  let skipDepth = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('--')) continue;

    // 1. 顶级符文名：	["Rune Name"] = {
    if (!currentRune) {
      const topMatch = rawLine.match(/^\t\["((?:[^"\\]|\\.)+)"\]\s*=\s*\{\s*$/);
      if (topMatch) {
        currentRune = {
          name: unescapeLuaStr(topMatch[1]),
          slots: {},
          mainType: 'Rune'
        };
      }
      continue;
    }

    // 2. 在符文内但尚未进入槽位块
    if (!currentSlot) {
      if (trimmed === '},' || trimmed === '}') {
        if (Object.keys(currentRune.slots).length > 0) {
          runes.push({
            name: currentRune.name,
            nameZhTw: translateNameEnToZhTw(currentRune.name, dictIndex),
            type: currentRune.mainType,
            icon: lookupRuneIcon(currentRune.name, dictIndex),
            slots: currentRune.slots
          });
        }
        currentRune = null;
        continue;
      }

      const slotMatch = rawLine.match(/^\t\t\["((?:[^"\\]|\\.)+)"\]\s*=\s*\{\s*$/);
      if (slotMatch) {
        currentSlot = {
          slot: unescapeLuaStr(slotMatch[1]),
          type: 'Rune',
          canSocketInUniqueItems: false,
          canSocketInJewellery: false,
          rawLines: [],
          bondedLines: []
        };
        slotDepth = 1;
        inBonded = false;
        bondedDepth = 0;
        skipBlock = false;
        skipDepth = 0;
      }
      continue;
    }

    // 3. 在槽位块内部追踪花括号深度
    const openCount = (trimmed.match(/\{/g) ?? []).length;
    const closeCount = (trimmed.match(/\}/g) ?? []).length;

    if (skipBlock) {
      skipDepth += openCount - closeCount;
      slotDepth += openCount - closeCount;
      if (skipDepth <= 0) {
        skipBlock = false;
        skipDepth = 0;
      }
      continue;
    }

    if (inBonded) {
      const prevBondedDepth = bondedDepth;
      bondedDepth += openCount - closeCount;
      slotDepth += openCount - closeCount;
      if (prevBondedDepth === 1 && trimmed.startsWith('"')) {
        const strMatch = trimmed.match(/^"((?:[^"\\]|\\.)+)",?$/);
        if (strMatch) {
          currentSlot.bondedLines.push(unescapeLuaStr(strMatch[1]));
        }
      }
      if (bondedDepth <= 0) {
        inBonded = false;
        bondedDepth = 0;
      }
      continue;
    }

    // 检查是否结束当前 slot 块
    const nextSlotDepth = slotDepth + openCount - closeCount;
    if (nextSlotDepth <= 0) {
      const mods = [
        ...translateModListWithMerge(currentSlot.rawLines, false, dictIndex),
        ...translateModListWithMerge(currentSlot.bondedLines, true, dictIndex)
      ];
      currentRune.slots[currentSlot.slot] = {
        slot: currentSlot.slot,
        type: currentSlot.type,
        limit: currentSlot.limit,
        levelReq: currentSlot.levelReq,
        canSocketInUniqueItems: currentSlot.canSocketInUniqueItems,
        canSocketInJewellery: currentSlot.canSocketInJewellery,
        mods
      };
      if (currentRune.mainType === 'Rune' && currentSlot.type !== 'Rune') {
        currentRune.mainType = currentSlot.type;
      }
      currentSlot = null;
      slotDepth = 0;
      continue;
    }

    slotDepth = nextSlotDepth;

    if (/^bonded\s*=\s*\{/.test(trimmed)) {
      const bd = openCount - closeCount;
      if (bd > 0) {
        inBonded = true;
        bondedDepth = bd;
      }
      continue;
    }

    if (/^(?:statOrder|tradeHashes)\s*=\s*\{/.test(trimmed)) {
      const sd = openCount - closeCount;
      if (sd > 0) {
        skipBlock = true;
        skipDepth = sd;
      }
      continue;
    }

    const typeMatch = trimmed.match(/^type\s*=\s*"([^"]+)"/);
    if (typeMatch) {
      currentSlot.type = typeMatch[1];
      continue;
    }
    const limitMatch = trimmed.match(/^limit\s*=\s*(\d+)/);
    if (limitMatch) {
      currentSlot.limit = Number(limitMatch[1]);
      continue;
    }
    const reqMatch = trimmed.match(/^levelReq\s*=\s*(\d+)/);
    if (reqMatch) {
      currentSlot.levelReq = Number(reqMatch[1]);
      continue;
    }
    if (/^canSocketInUniqueItems\s*=\s*true\b/.test(trimmed)) {
      currentSlot.canSocketInUniqueItems = true;
      continue;
    }
    if (/^canSocketInJewellery\s*=\s*true\b/.test(trimmed)) {
      currentSlot.canSocketInJewellery = true;
      continue;
    }

    if (trimmed.startsWith('"')) {
      const strMatch = trimmed.match(/^"((?:[^"\\]|\\.)+)",?$/);
      if (strMatch) {
        currentSlot.rawLines.push(unescapeLuaStr(strMatch[1]));
      }
    }
  }

  return runes;
}
