import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  lookupItemIcon,
  translateNameEnToZhTw,
  translateStatEnToZhTw,
  type DictionaryIndex
} from '@poe2-planner/i18n-bridge';
import type { UniqueJewelTemplate } from '@poe2-planner/shared';

function pickDefaultVariantMods(rawLines: string[]): string[] {
  const variants: string[] = [];
  let selectedVariant = 0;

  for (const line of rawLines) {
    if (line.startsWith('Variant:')) {
      variants.push(line.slice('Variant:'.length).trim());
    } else if (line.startsWith('Selected Variant:')) {
      selectedVariant = Number(line.slice('Selected Variant:'.length).trim()) || 0;
    }
  }

  if (selectedVariant === 0 && variants.length > 0) {
    const curIdx = variants.findIndex((v) => v.toLowerCase() === 'current');
    selectedVariant = curIdx >= 0 ? curIdx + 1 : variants.length;
  }

  const modLines: string[] = [];
  for (const line of rawLines) {
    if (
      line.startsWith('Source:') ||
      line.startsWith('League:') ||
      line.startsWith('Variant:') ||
      line.startsWith('Version:') ||
      line.startsWith('Selected Variant:') ||
      line.startsWith('Has Alt Variant:')
    ) {
      continue;
    }

    // 过滤非选中 variant 的词缀
    const varMatch = line.match(/^\{variant:([^}]+)\}(.*)$/);
    if (varMatch) {
      const ids = varMatch[1].split(',').map((s) => Number(s.trim()));
      if (selectedVariant > 0 && !ids.includes(selectedVariant)) {
        continue;
      }
    }

    const verMatch = line.match(/^\{version:([^}]+)\}(.*)$/);
    if (verMatch && variants.length > 0) {
      // 保留通用或最新 version 行
      const ids = verMatch[1].split(',').map((s) => Number(s.trim()));
      if (!ids.includes(1) && selectedVariant > 1) {
        continue;
      }
    }

    const cleaned = line
      .replace(/^\{[^}]+\}/g, '')
      .replace(/\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g, (_, a: string, b: string) => {
        const mid = (Number(a) + Number(b)) / 2;
        return Number.isInteger(mid) ? String(mid) : mid.toFixed(0);
      })
      .trim();

    if (cleaned) {
      modLines.push(cleaned);
    }
  }
  return modLines;
}

export async function loadUniqueJewels(
  repoRoot: string,
  dictIndex: DictionaryIndex
): Promise<UniqueJewelTemplate[]> {
  const jewelLuaPath = join(
    repoRoot,
    'vendor',
    'PathOfBuilding-PoE2',
    'src',
    'Data',
    'Uniques',
    'jewel.lua'
  );
  const rawLua = await readFile(jewelLuaPath, 'utf8');
  const blocks = [...rawLua.matchAll(/\[\[([\s\S]*?)\]\]/g)];

  const results: UniqueJewelTemplate[] = [];

  for (const m of blocks) {
    const lines = m[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    const name = lines[0];
    const baseName = lines[1];
    const bodyLines = pickDefaultVariantMods(lines.slice(2));

    const rawTemplate = [`Rarity: UNIQUE`, name, baseName, 'Implicits: 0', ...bodyLines].join(
      '\n'
    );

    const previewMods = bodyLines
      .filter(
        (l) =>
          !l.startsWith('Limited to:') &&
          !l.startsWith('Radius:') &&
          l !== 'Corrupted' &&
          l !== 'Historic'
      )
      .map((l) => translateStatEnToZhTw(l, dictIndex).text);

    results.push({
      name,
      nameZhTw: translateNameEnToZhTw(name, dictIndex),
      baseName,
      baseNameZhTw: translateNameEnToZhTw(baseName, dictIndex),
      icon: lookupItemIcon(name, baseName, 'UNIQUE', dictIndex, 'jewel'),
      rawTemplate,
      previewMods
    });
  }

  // 附加 4 个常用稀有珠宝预设，便于玩家快速插槽并测试属性提升
  const rarePresets: Array<{
    name: string;
    nameZhTw: string;
    baseName: string;
    mods: string[];
  }> = [
    {
      name: 'Preset Fire & Life Ruby',
      nameZhTw: '預設稀有紅寶石（生命/火焰/暴傷）',
      baseName: 'Ruby',
      mods: [
        '15% increased Fire Damage',
        '12% increased Critical Damage Bonus',
        '10% increased Maximum Energy Shield'
      ]
    },
    {
      name: 'Preset Crit & Speed Emerald',
      nameZhTw: '預設稀有綠寶石（攻速/暴率/閃避）',
      baseName: 'Emerald',
      mods: [
        '12% increased Critical Hit Chance',
        '6% increased Attack Speed',
        '15% increased Evasion Rating'
      ]
    },
    {
      name: 'Preset Spell & ES Sapphire',
      nameZhTw: '預設稀有藍寶石（法傷/施速/護盾）',
      baseName: 'Sapphire',
      mods: [
        '15% increased Spell Damage',
        '5% increased Cast Speed',
        '15% increased Maximum Energy Shield'
      ]
    },
    {
      name: 'Preset Lightning Sapphire',
      nameZhTw: '預設稀有藍寶石（閃電/暴率/魔力回復）',
      baseName: 'Sapphire',
      mods: [
        '15% increased Lightning Damage',
        '12% increased Critical Hit Chance for Spells',
        '12% increased Mana Regeneration Rate'
      ]
    }
  ];

  for (const preset of rarePresets) {
    results.push({
      name: preset.name,
      nameZhTw: preset.nameZhTw,
      baseName: preset.baseName,
      baseNameZhTw: translateNameEnToZhTw(preset.baseName, dictIndex),
      icon: lookupItemIcon(preset.name, preset.baseName, 'RARE', dictIndex, 'jewel'),
      rawTemplate: [
        'Rarity: RARE',
        preset.name,
        preset.baseName,
        'Implicits: 0',
        ...preset.mods
      ].join('\n'),
      previewMods: preset.mods.map((l) => translateStatEnToZhTw(l, dictIndex).text)
    });
  }

  return results;
}
