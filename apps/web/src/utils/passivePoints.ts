import type { PassivePointBudget, TreeNodeView } from '@poe2-planner/shared';

export const DEFAULT_QUEST_PASSIVE_POINTS = 24;
export const DEFAULT_MAX_ASC_POINTS = 8;

export interface PassiveBudgetOptions {
  level: number;
  freeAllocatedSet?: Set<number>;
  questPointsMax?: number;
  extraPoints?: number;
  extraWeaponSetPoints?: number;
  maxAscPoints?: number;
}

export interface PassiveAllocationValidation {
  ok: boolean;
  kind?: 'ws1' | 'ws2' | 'ws3' | 'regular' | 'asc';
  reason?: string;
}

/**
 * 按照 PoB2 PassiveSpec:CountAllocNodes 与 Build.lua 规则统计天赋点数消耗与上限
 */
export function computePassivePointBudget(
  allocatedIds: Iterable<number>,
  ws1Ids: Iterable<number>,
  ws2Ids: Iterable<number>,
  nodeById: Map<number, TreeNodeView>,
  options: PassiveBudgetOptions,
  ws3Ids: Iterable<number> = []
): PassivePointBudget {
  const ws1Set = ws1Ids instanceof Set ? ws1Ids : new Set(ws1Ids);
  const ws2Set = ws2Ids instanceof Set ? ws2Ids : new Set(ws2Ids);
  const ws3Set = ws3Ids instanceof Set ? ws3Ids : new Set(ws3Ids);
  const freeSet = options.freeAllocatedSet;

  let sharedUsed = 0;
  let weaponSet1Used = 0;
  let weaponSet2Used = 0;
  let weaponSet3Used = 0;
  let ascUsed = 0;

  for (const id of allocatedIds) {
    const node = nodeById.get(id);
    if (!node) continue;
    // 职业起点、升华起点及免费授予节点不计入天赋点消耗（对齐 PoB2 PassiveSpec:CountAllocNodes）
    if ((node.classesStart && node.classesStart.length > 0) || node.isAscendancyStart) {
      continue;
    }
    if (node.isFreeAllocate || freeSet?.has(id)) {
      continue;
    }
    if (node.ascendancyName) {
      if (!node.isMultipleChoiceOption) {
        ascUsed += 1;
      }
      continue;
    }
    if (ws1Set.has(id)) {
      weaponSet1Used += 1;
    } else if (ws2Set.has(id)) {
      weaponSet2Used += 1;
    } else if (ws3Set.has(id)) {
      weaponSet3Used += 1;
    } else {
      sharedUsed += 1;
    }
  }

  const level = Math.max(1, Math.floor(options.level || 1));
  const questPointsMax = Math.max(0, options.questPointsMax ?? DEFAULT_QUEST_PASSIVE_POINTS);
  const extraPoints = options.extraPoints ?? 0;
  const extraWeaponSetPoints = options.extraWeaponSetPoints ?? 0;
  const maxAscPoints = Math.max(0, options.maxAscPoints ?? DEFAULT_MAX_ASC_POINTS);

  // 多套武器集节点共享同一个角色常规天赋预算，取 max(ws1, ws2, ws3) 加上共用节点数
  const regularUsed = sharedUsed + Math.max(weaponSet1Used, weaponSet2Used, weaponSet3Used);
  const maxRegularPoints = Math.max(0, level - 1 + questPointsMax + extraPoints);
  const maxWeaponSetPoints = questPointsMax + extraWeaponSetPoints;

  return {
    regularUsed,
    sharedUsed,
    weaponSet1Used,
    weaponSet2Used,
    weaponSet3Used,
    ascUsed,
    secondaryAscUsed: 0,
    questPointsMax,
    extraPoints,
    extraWeaponSetPoints,
    maxRegularPoints,
    maxWeaponSetPoints,
    maxAscPoints
  };
}

/**
 * 在已有基础上按指定路径和画笔模式模拟加点后的节点集合与武器集分配
 */
export function simulatePathAllocation(
  allocatedSet: Set<number>,
  ws1Set: Set<number>,
  ws2Set: Set<number>,
  path: number[],
  brush: 0 | 1 | 2 | 3,
  nodeById: Map<number, TreeNodeView>,
  ws3Set: Set<number> = new Set()
): {
  nextAllocated: Set<number>;
  nextWs1: Set<number>;
  nextWs2: Set<number>;
  nextWs3: Set<number>;
} {
  const nextAllocated = new Set(allocatedSet);
  const nextWs1 = new Set(ws1Set);
  const nextWs2 = new Set(ws2Set);
  const nextWs3 = new Set(ws3Set);

  for (const id of path) {
    nextAllocated.add(id);
    const pn = nodeById.get(id);
    // 关键天赋/升华/珠宝插槽在游戏机制上必须归属共用 (Set 0)
    const forceShared =
      Boolean(pn?.isKeystone) || Boolean(pn?.isJewelSocket) || Boolean(pn?.ascendancyName);
    const mode = forceShared ? 0 : brush;
    nextWs1.delete(id);
    nextWs2.delete(id);
    nextWs3.delete(id);
    if (mode === 1) nextWs1.add(id);
    if (mode === 2) nextWs2.add(id);
    if (mode === 3) nextWs3.add(id);
  }

  return { nextAllocated, nextWs1, nextWs2, nextWs3 };
}

/**
 * 校验加点是否超出等级+剧情常规点上限、一号手/二号手 24 点上限或升华 8 点上限。
 * 当某项已超出上限时（例如降低角色等级或导入超限构筑），仅拦截继续增加该超限项的操作，允许取消点选或补齐另一把武器的空余点数。
 */
export function validatePassiveAllocation(
  current: PassivePointBudget,
  next: PassivePointBudget,
  level: number
): PassiveAllocationValidation {
  if (
    next.weaponSet1Used > next.maxWeaponSetPoints &&
    next.weaponSet1Used > current.weaponSet1Used
  ) {
    return {
      ok: false,
      kind: 'ws1',
      reason: `一号手（红）天赋上限 ${next.maxWeaponSetPoints} 点（当前 ${current.weaponSet1Used}/${next.maxWeaponSetPoints}，本次需 +${next.weaponSet1Used - current.weaponSet1Used} 点）`
    };
  }

  if (
    next.weaponSet2Used > next.maxWeaponSetPoints &&
    next.weaponSet2Used > current.weaponSet2Used
  ) {
    return {
      ok: false,
      kind: 'ws2',
      reason: `二号手（绿）天赋上限 ${next.maxWeaponSetPoints} 点（当前 ${current.weaponSet2Used}/${next.maxWeaponSetPoints}，本次需 +${next.weaponSet2Used - current.weaponSet2Used} 点）`
    };
  }

  const nextWs3 = next.weaponSet3Used ?? 0;
  const curWs3 = current.weaponSet3Used ?? 0;
  if (nextWs3 > next.maxWeaponSetPoints && nextWs3 > curWs3) {
    return {
      ok: false,
      kind: 'ws3',
      reason: `三号手（蓝）天赋上限 ${next.maxWeaponSetPoints} 点（当前 ${curWs3}/${next.maxWeaponSetPoints}，本次需 +${nextWs3 - curWs3} 点）`
    };
  }

  if (next.ascUsed > next.maxAscPoints && next.ascUsed > current.ascUsed) {
    return {
      ok: false,
      kind: 'asc',
      reason: `升华天赋上限 ${next.maxAscPoints} 点（当前 ${current.ascUsed}/${next.maxAscPoints}，本次需 +${next.ascUsed - current.ascUsed} 点）`
    };
  }

  if (next.regularUsed > next.maxRegularPoints && next.regularUsed > current.regularUsed) {
    const lv = Math.max(1, Math.floor(level || 1));
    const extraText = next.extraPoints > 0 ? ` + 额外 ${next.extraPoints}` : '';
    return {
      ok: false,
      kind: 'regular',
      reason: `Lv.${lv} 常规天赋上限 ${next.maxRegularPoints} 点（升级 ${lv - 1} + 剧情 ${next.questPointsMax}${extraText}），当前 ${current.regularUsed} 点，本次需再消耗 ${next.regularUsed - current.regularUsed} 点`
    };
  }

  return { ok: true };
}
