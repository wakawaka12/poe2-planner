import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  lookupItemIcon,
  parsePobRawItemDetails,
  translateNameEnToZhTw,
  type DictionaryIndex
} from '@poe2-planner/i18n-bridge';
import type { UniqueItemTemplate } from '@poe2-planner/shared';

async function loadTwoHandedBaseSet(repoRoot: string): Promise<Set<string>> {
  const twoHanded = new Set<string>();
  const basesDir = join(repoRoot, 'vendor', 'PathOfBuilding-PoE2', 'src', 'Data', 'Bases');
  for (const file of ['axe.lua', 'mace.lua', 'sword.lua']) {
    try {
      const raw = await readFile(join(basesDir, file), 'utf8');
      const blocks = raw.split(/itemBases\["([^"]+)"\]\s*=\s*\{/);
      for (let i = 1; i < blocks.length; i += 2) {
        const rawKey = blocks[i];
        const body = blocks[i + 1] ?? '';
        const head = body.slice(0, body.indexOf('\n}') + 2 || 500);
        const nameMatch = head.match(/\bname\s*=\s*"([^"]+)"/);
        const baseName = nameMatch ? nameMatch[1] : rawKey;
        if (head.includes('socketLimit = 4') || head.includes('Two Hand')) {
          twoHanded.add(baseName);
        }
      }
    } catch {
      // ignore missing file
    }
  }
  return twoHanded;
}

function resolveValidSlots(
  fileName: string,
  baseName: string,
  twoHandedBases: Set<string>
): { category: string; validSlots: string[] } {
  const cat = fileName.replace(/\.lua$/i, '').toLowerCase();
  switch (cat) {
    case 'helmet':
      return { category: 'helmet', validSlots: ['Helmet'] };
    case 'body':
      return { category: 'body armour', validSlots: ['Body Armour'] };
    case 'gloves':
      return { category: 'gloves', validSlots: ['Gloves'] };
    case 'boots':
      return { category: 'boots', validSlots: ['Boots'] };
    case 'amulet':
      return { category: 'amulet', validSlots: ['Amulet'] };
    case 'ring':
      return { category: 'ring', validSlots: ['Ring 1', 'Ring 2', 'Ring 3'] };
    case 'belt':
      return { category: 'belt', validSlots: ['Belt'] };
    case 'coin':
      return {
        category: "prospero's coin",
        validSlots: ["Prospero's Coin 1", "Prospero's Coin 2"]
      };
    case 'shield':
    case 'focus':
    case 'quiver':
      return { category: cat, validSlots: ['Weapon 2', 'Weapon 2 Swap', 'Weapon 2 Set 3'] };
    case 'bow':
    case 'crossbow':
    case 'staff':
    case 'talisman':
      return { category: cat, validSlots: ['Weapon 1', 'Weapon 1 Swap', 'Weapon 1 Set 3'] };
    case 'wand':
    case 'sceptre':
    case 'spear':
    case 'dagger':
    case 'claw':
    case 'flail':
      return {
        category: cat,
        validSlots: ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3']
      };
    case 'mace':
    case 'axe':
    case 'sword':
      return twoHandedBases.has(baseName)
        ? { category: cat, validSlots: ['Weapon 1', 'Weapon 1 Swap', 'Weapon 1 Set 3'] }
        : {
            category: cat,
            validSlots: ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3']
          };
    case 'flask': {
      const lower = baseName.toLowerCase();
      if (lower.includes('charm')) {
        return { category: 'charm', validSlots: ['Charm 1', 'Charm 2', 'Charm 3'] };
      }
      if (lower.includes('life flask')) {
        return { category: 'life flask', validSlots: ['Flask 1'] };
      }
      if (lower.includes('mana flask')) {
        return { category: 'mana flask', validSlots: ['Flask 2'] };
      }
      return { category: 'flask', validSlots: ['Flask 1', 'Flask 2'] };
    }
    default:
      return { category: cat, validSlots: [] };
  }
}

function buildUniqueRawTemplate(name: string, baseName: string, bodyLines: string[]): string {
  const variants: string[] = [];
  const versions: string[] = [];
  let selectedVariant = 0;

  for (const line of bodyLines) {
    if (line.startsWith('Variant:')) {
      variants.push(line.slice('Variant:'.length).trim());
    } else if (line.startsWith('Version:')) {
      versions.push(line.slice('Version:'.length).trim());
    } else if (line.startsWith('Selected Variant:')) {
      selectedVariant = Number(line.slice('Selected Variant:'.length).trim()) || 0;
    }
  }

  if (selectedVariant === 0 && variants.length > 0) {
    const curIdx = variants.findIndex((v) => v.toLowerCase() === 'current');
    selectedVariant = curIdx >= 0 ? curIdx + 1 : variants.length;
  }
  const curVersionIdx = versions.findIndex((v) => v.toLowerCase() === 'current');
  const selectedVersion =
    curVersionIdx >= 0 ? curVersionIdx + 1 : versions.length > 0 ? versions.length : 0;

  let rawImplicitCount = 0;
  let seenImplicitsHeader = false;
  let remainingOriginalImplicits = 0;
  const implicitLines: string[] = [];
  const explicitLines: string[] = [];
  const metaTailLines: string[] = [];

  for (const line of bodyLines) {
    if (
      line.startsWith('Source:') ||
      line.startsWith('League:') ||
      line.startsWith('Variant:') ||
      line.startsWith('Version:') ||
      line.startsWith('Selected Variant:') ||
      line.startsWith('Has Alt Variant:') ||
      line.startsWith('Requires Level') ||
      line.startsWith('LevelReq:') ||
      line.startsWith('Item Level:') ||
      line.startsWith('Sockets:')
    ) {
      continue;
    }

    const impHeader = line.match(/^Implicits:\s*(\d+)/i);
    if (impHeader) {
      rawImplicitCount = Number(impHeader[1]);
      remainingOriginalImplicits = rawImplicitCount;
      seenImplicitsHeader = true;
      continue;
    }

    const wasImplicitSlot = seenImplicitsHeader && remainingOriginalImplicits > 0;
    if (wasImplicitSlot) {
      remainingOriginalImplicits -= 1;
    }

    // 过滤未选中的 variant / version 行
    const varMatch = line.match(/\{variant:([\d,]+)\}/);
    if (varMatch && selectedVariant > 0) {
      const ids = varMatch[1].split(',').map((s) => Number(s.trim()));
      if (!ids.includes(selectedVariant)) {
        continue;
      }
    }

    const verMatch = line.match(/\{version:([\d,]+)\}/);
    if (verMatch && selectedVersion > 0) {
      const ids = verMatch[1].split(',').map((s) => Number(s.trim()));
      if (!ids.includes(selectedVersion)) {
        continue;
      }
    }

    // 剥离变体/版本/标签元数据，保留 fractured/desecrated/mutated/crafted
    let cleaned = line
      .replace(/\{(?:variant|version|tags|range):[^}]*\}/gi, '')
      .replace(/\{scourge\}/gi, '')
      .replace(/normal\{([^}]*)\}/gi, '$1')
      .replace(/\(([-+]?\d+(?:\.\d+)?)-([-+]?\d+(?:\.\d+)?)\)/g, (_, a: string, b: string) => {
        const na = Number(a);
        const nb = Number(b);
        const mid = (na + nb) / 2;
        if (Number.isInteger(mid)) return String(mid);
        return Math.abs(na) < 1 && Math.abs(nb) < 1 ? mid.toFixed(1) : mid.toFixed(0);
      })
      .trim();

    if (!cleaned) continue;

    if (cleaned === 'Corrupted' || cleaned === 'Mirrored') {
      metaTailLines.push(cleaned);
    } else if (wasImplicitSlot) {
      implicitLines.push(cleaned);
    } else {
      explicitLines.push(cleaned);
    }
  }

  return [
    'Rarity: UNIQUE',
    name,
    baseName,
    `Implicits: ${implicitLines.length}`,
    ...implicitLines,
    ...explicitLines,
    ...metaTailLines
  ].join('\n');
}

export async function loadUniqueItems(
  repoRoot: string,
  dictIndex: DictionaryIndex
): Promise<UniqueItemTemplate[]> {
  const uniqDir = join(repoRoot, 'vendor', 'PathOfBuilding-PoE2', 'src', 'Data', 'Uniques');
  const twoHandedBases = await loadTwoHandedBaseSet(repoRoot);
  const files = (await readdir(uniqDir))
    .filter((f) => f.endsWith('.lua') && f.toLowerCase() !== 'jewel.lua')
    .sort();

  const items: UniqueItemTemplate[] = [];

  for (const fileName of files) {
    const raw = await readFile(join(uniqDir, fileName), 'utf8');
    const blocks = [...raw.matchAll(/\[\[([\s\S]*?)\]\]/g)];
    for (const m of blocks) {
      const lines = m[1]
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) continue;

      const name = lines[0];
      const baseName = lines[1];
      const { category, validSlots } = resolveValidSlots(fileName, baseName, twoHandedBases);
      if (validSlots.length === 0) continue;

      const rawTemplate = buildUniqueRawTemplate(name, baseName, lines.slice(2));
      const parsedDetails = parsePobRawItemDetails(rawTemplate, dictIndex);
      const previewMods = parsedDetails.mods.map((mod) =>
        mod.translated ? mod.zhTw : mod.en
      );

      items.push({
        name,
        nameZhTw: translateNameEnToZhTw(name, dictIndex),
        baseName,
        baseNameZhTw: translateNameEnToZhTw(baseName, dictIndex),
        category,
        validSlots,
        icon: lookupItemIcon(name, baseName, 'UNIQUE', dictIndex, category),
        rawTemplate,
        previewMods
      });
    }
  }

  items.sort((a, b) => a.nameZhTw.localeCompare(b.nameZhTw, 'zh-Hant'));
  return items;
}
