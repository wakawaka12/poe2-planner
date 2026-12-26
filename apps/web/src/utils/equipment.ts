import type {
  EquippedItemState,
  ItemModKind,
  ParsedItemResult,
  RuneMetaItem
} from '@poe2-planner/shared';

export const SLOT_LABELS_ZH: Record<string, string> = {
  'Weapon 1': '主手武器 (武器集 1)',
  'Weapon 2': '副手 / 盾牌 (武器集 1)',
  'Weapon 1 Swap': '主手武器 (武器集 2)',
  'Weapon 2 Swap': '副手 / 盾牌 (武器集 2)',
  Helmet: '頭部',
  'Body Armour': '胸甲',
  Gloves: '手套',
  Boots: '鞋子',
  Amulet: '項鍊 (護身符)',
  'Ring 1': '戒指 1',
  'Ring 2': '戒指 2',
  Belt: '腰帶',
  'Charm 1': '護符 1',
  'Charm 2': '護符 2',
  'Charm 3': '護符 3',
  'Flask 1': '藥劑 1',
  'Flask 2': '藥劑 2'
};

export const EXTRA_SLOT_LABELS_ZH: Record<string, string> = {
  'Ring 3': '戒指 3 (額外戒位)',
  'Weapon 1 Set 3': '主手武器 (武器集 3)',
  'Weapon 2 Set 3': '副手 / 盾牌 (武器集 3)',
  "Prospero's Coin 1": '普羅斯佩羅硬幣 1',
  "Prospero's Coin 2": '普羅斯佩羅硬幣 2',
  'Arm 1': '超然右臂 (Arm 1)',
  'Arm 2': '超然左臂 (Arm 2)',
  'Leg 1': '超然右腿 (Leg 1)',
  'Leg 2': '超然左腿 (Leg 2)'
};

export const RARITY_LABELS_ZH: Record<string, string> = {
  UNIQUE: '傳奇',
  RARE: '稀有',
  MAGIC: '魔法',
  NORMAL: '普通'
};

export const MOD_KIND_LABELS_ZH: Record<ItemModKind, string> = {
  implicit: '基底',
  explicit: '顯性',
  rune: '符文',
  enchant: '附魔',
  fractured: '破裂',
  desecrated: '褻瀆',
  mutated: '變異',
  crafted: '工藝'
};

export function getModKindBadgeClass(kind?: ItemModKind): string {
  switch (kind) {
    case 'rune':
      return 'border-[#1E4A52] text-[#00E5FF] bg-[#0E1E22]';
    case 'enchant':
      return 'border-[#254231] text-[#00E676] bg-[#0F1E16]';
    case 'fractured':
      return 'border-[#4D3D1A] text-[#FFD54F] bg-[#1F1A0E]';
    case 'desecrated':
      return 'border-[#3A284A] text-[#C89BFF] bg-[#191220]';
    case 'mutated':
      return 'border-[#4D2222] text-[#FF7870] bg-[#211111]';
    case 'implicit':
      return 'border-[#2A3127] text-[#A8B0A0] bg-[#171A15]';
    default:
      return 'border-[#252922] text-[#8E9587] bg-[#141713]';
  }
}

export function toProxiedIconUrl(url?: string): string | undefined {
  if (!url || !url.startsWith('http')) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'web.poecdn.com') {
      return `/api/assets/icon?u=${encodeURIComponent(url)}`;
    }
  } catch {
    return undefined;
  }
  return url;
}

export interface ApplicableRuneOption {
  name: string;
  nameZhTw: string;
  type: string;
  icon?: string;
  limit?: number;
  mods: Array<{ en: string; zhTw: string; translated: boolean; bonded?: boolean }>;
}

export function getValidRunesForSlot(
  slot: EquippedItemState,
  runesMeta: RuneMetaItem[]
): ApplicableRuneOption[] {
  const baseType = (slot.augmentBaseType || '').toLowerCase();
  const specificType = (slot.augmentSpecificType || '').toLowerCase();
  const soulCoreSet = new Set(
    (slot.augmentSoulCoreTypes ?? []).map((s) => s.toLowerCase())
  );
  const restrict = slot.augmentRestrict || '';
  const rarityUpper = (slot.rarity || '').toUpperCase();
  const isUnique = rarityUpper === 'UNIQUE' || rarityUpper === 'RELIC';
  const isJewellery =
    specificType === 'ring' || specificType === 'amulet' || specificType === 'belt';

  const result: ApplicableRuneOption[] = [];
  for (const rune of runesMeta) {
    const matchedMods: ApplicableRuneOption['mods'] = [];
    let matchedLimit: number | undefined;
    let matchedType = rune.type;

    for (const sMeta of Object.values(rune.slots)) {
      const sKey = sMeta.slot.toLowerCase();
      const slotMatches =
        sKey === baseType ||
        sKey === specificType ||
        (sMeta.type === 'SoulCore' && soulCoreSet.has(sKey));
      if (!slotMatches) continue;
      if (restrict && sMeta.type !== restrict) continue;
      if (isUnique && !sMeta.canSocketInUniqueItems) continue;
      if (isJewellery && !sMeta.canSocketInJewellery) continue;

      matchedType = sMeta.type;
      if (sMeta.limit !== undefined) matchedLimit = sMeta.limit;
      matchedMods.push(...sMeta.mods);
    }

    if (matchedMods.length > 0) {
      result.push({
        name: rune.name,
        nameZhTw: rune.nameZhTw,
        type: matchedType,
        icon: rune.icon,
        limit: matchedLimit,
        mods: matchedMods
      });
    }
  }
  return result;
}

export function getSlotDisplayName(slotName: string): string {
  return SLOT_LABELS_ZH[slotName] ?? EXTRA_SLOT_LABELS_ZH[slotName] ?? slotName;
}

export function pickBestTargetSlot(
  parsed: ParsedItemResult,
  currentSlot: string,
  weaponSet: 1 | 2 | 3,
  slotMap: Map<string, EquippedItemState>,
  hasThirdRing: boolean,
  hasThirdWeaponSet = false
): {
  targetSlot: string | null;
  availableSlots: string[];
  autoSwitched: boolean;
} {
  if (parsed.isJewel) {
    return { targetSlot: null, availableSlots: [], autoSwitched: false };
  }

  const rawSuggested = parsed.suggestedSlots ?? (parsed.primarySlot ? [parsed.primarySlot] : []);
  const availableSlots = rawSuggested.filter((s) => {
    if (s === 'Ring 3') return hasThirdRing;
    if (s === 'Weapon 1 Set 3' || s === 'Weapon 2 Set 3') return hasThirdWeaponSet;
    if (s.startsWith("Prospero's Coin")) return slotMap.has(s);
    if (s === 'Arm 1' || s === 'Arm 2' || s === 'Leg 1' || s === 'Leg 2') return slotMap.has(s);
    return true;
  });

  if (availableSlots.length === 0) {
    return { targetSlot: currentSlot || null, availableSlots: [], autoSwitched: false };
  }

  if (currentSlot && availableSlots.includes(currentSlot)) {
    return { targetSlot: currentSlot, availableSlots, autoSwitched: false };
  }

  // 若包含武器槽位，优先遵循当前激活的武器套 (Weapon Set 1 / 2 / 3)
  const hasWeaponSlots = availableSlots.some((s) => s.startsWith('Weapon '));
  if (hasWeaponSlots) {
    const preferredOrder =
      weaponSet === 3
        ? ['Weapon 1 Set 3', 'Weapon 2 Set 3', 'Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap']
        : weaponSet === 2
          ? ['Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1', 'Weapon 2', 'Weapon 1 Set 3', 'Weapon 2 Set 3']
          : ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap', 'Weapon 1 Set 3', 'Weapon 2 Set 3'];
    const setMatched = preferredOrder.filter((s) => availableSlots.includes(s));
    if (setMatched.length > 0) {
      return { targetSlot: setMatched[0], availableSlots, autoSwitched: true };
    }
  }

  // 戒指/护符等同类多槽位优先挑选空槽
  const emptySlot = availableSlots.find((s) => {
    const cur = slotMap.get(s);
    return !cur || cur.id <= 0;
  });
  const picked = emptySlot ?? availableSlots[0];
  return {
    targetSlot: picked,
    availableSlots,
    autoSwitched: picked !== currentSlot
  };
}
