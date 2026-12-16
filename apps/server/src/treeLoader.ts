import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ASCENDANCY_ZH_TW,
  CLASS_ZH_TW,
  translateNameEnToZhTw,
  translateStatEnToZhTw,
  type DictionaryIndex
} from '@poe2-planner/i18n-bridge';
import type {
  TreeClassMeta,
  TreeMetaResponse,
  TreeNodeOptionView,
  TreeNodeView
} from '@poe2-planner/shared';

interface RawTreeNode {
  skill: number;
  name?: string;
  icon?: string;
  group?: number;
  orbit?: number;
  orbitIndex?: number;
  isNotable?: boolean;
  isKeystone?: boolean;
  isJewelSocket?: boolean;
  isAscendancyStart?: boolean;
  isFreeAllocate?: boolean;
  isMultipleChoiceOption?: boolean;
  isSwitchable?: boolean;
  isOnlyImage?: boolean;
  ascendancyName?: string;
  classesStart?: string[];
  stats?: string[];
  recipe?: string[];
  options?: Record<string, { name?: string; icon?: string; stats?: string[] }>;
  connections?: Array<{ id: number; orbit?: number }>;
}

export const EMOTION_ZH_TW: Record<string, string> = {
  Ire: '憤怒',
  Guilt: '罪惡',
  Greed: '貪婪',
  Paranoia: '偏執',
  Envy: '忌妒',
  Disgust: '厭惡',
  Despair: '絕望',
  Fear: '恐懼',
  Suffering: '苦難',
  Isolation: '孤立',
  Contempt: '怨恨',
  Ferocity: '蔑視',
  Melancholy: '憂鬱'
};

const CLASS_START_ATTR_ZH_TW: Record<number, string> = {
  54447: '智慧區',
  44683: '敏捷 / 智慧區',
  50459: '敏捷區',
  50986: '力量 / 敏捷區',
  47175: '力量區',
  61525: '力量 / 智慧區'
};

interface RawTreeJson {
  constants: {
    orbitRadii: number[];
    orbitAnglesByOrbit: number[][];
  };
  classes: Array<{
    name: string;
    ascendancies?: Array<{ name: string }>;
  }>;
  groups: Array<{ x: number; y: number; nodes?: number[] } | null> | Record<string, { x: number; y: number }>;
  nodes: Record<string, RawTreeNode>;
  min_x?: number;
  max_x?: number;
  min_y?: number;
  max_y?: number;
}

export async function loadTreeMeta(
  repoRoot: string,
  dictIndex: DictionaryIndex
): Promise<TreeMetaResponse> {
  const tree10Path = join(repoRoot, 'data', 'assets', 'tree-1_0.json');
  const tree05Path = join(
    repoRoot,
    'vendor',
    'PathOfBuilding-PoE2',
    'src',
    'TreeData',
    '0_5',
    'tree.json'
  );
  let treePath = tree10Path;
  try {
    await access(tree10Path);
  } catch {
    treePath = tree05Path;
  }
  const raw = JSON.parse(await readFile(treePath, 'utf8')) as RawTreeJson;
  const { orbitRadii, orbitAnglesByOrbit } = raw.constants;

  const recipeByName = new Map<string, string[]>();
  try {
    const raw05 = JSON.parse(await readFile(tree05Path, 'utf8')) as RawTreeJson;
    for (const rn of Object.values(raw05.nodes)) {
      if (rn.isNotable && rn.name && Array.isArray(rn.recipe) && rn.recipe.length > 0) {
        recipeByName.set(rn.name, rn.recipe);
      }
    }
  } catch {
    // 若缺少 0_5 天赋文件则忽略回退配方
  }

  let spriteIndex: {
    tileSize: number;
    cols: number;
    icons: Record<string, number>;
  } | null = null;
  try {
    const idxRaw = await readFile(
      join(repoRoot, 'data', 'assets', 'tree-icons-index.json'),
      'utf8'
    );
    spriteIndex = JSON.parse(idxRaw) as {
      tileSize: number;
      cols: number;
      icons: Record<string, number>;
    };
  } catch {
    spriteIndex = null;
  }

  const nodeMap = new Map<number, TreeNodeView>();
  const neighborMap = new Map<number, Set<number>>();
  const startNodeByClass = new Map<string, number>();

  const isGroupsArray = Array.isArray(raw.groups);
  const playableClassSet = new Set(raw.classes.map((c) => c.name));

  for (const rawNode of Object.values(raw.nodes)) {
    if (typeof rawNode.skill !== 'number' || rawNode.isOnlyImage) continue;
    const grp =
      rawNode.group !== undefined
        ? isGroupsArray
          ? (raw.groups as Array<{ x: number; y: number } | null>)[rawNode.group - 1]
          : (raw.groups as Record<string, { x: number; y: number }>)[String(rawNode.group)]
        : undefined;
    if (!grp) continue;

    const orbit = rawNode.orbit ?? 0;
    const orbitIdx = rawNode.orbitIndex ?? 0;
    const radius = orbitRadii[orbit] ?? 0;
    const angle = orbitAnglesByOrbit[orbit]?.[orbitIdx] ?? 0;
    const x = grp.x + radius * Math.sin(angle);
    const y = grp.y - radius * Math.cos(angle);

    let classesStart: string[] | undefined = rawNode.classesStart;
    let classesStartZhTw: string[] | undefined;
    let startAttributeLabelZhTw: string | undefined;
    let nodeNameZhTw = translateNameEnToZhTw(rawNode.name ?? '', dictIndex);

    if (rawNode.classesStart && rawNode.classesStart.length > 0) {
      for (const clsName of rawNode.classesStart) {
        startNodeByClass.set(clsName, rawNode.skill);
      }
      const playableStarts = rawNode.classesStart.filter((c) => playableClassSet.has(c));
      classesStart = playableStarts.length > 0 ? playableStarts : rawNode.classesStart;
      classesStartZhTw = classesStart.map((c) => CLASS_ZH_TW[c] ?? c);
      nodeNameZhTw = `${classesStartZhTw.join(' / ')} 起點`;
      startAttributeLabelZhTw = CLASS_START_ATTR_ZH_TW[rawNode.skill];
    }

    const translatedStats = (rawNode.stats ?? []).map((en) => {
      const res = translateStatEnToZhTw(en, dictIndex);
      return {
        en,
        zhTw: res.text,
        translated: res.translated
      };
    });

    let optionsView: Record<string, TreeNodeOptionView> | undefined;
    if (rawNode.isSwitchable && rawNode.options) {
      optionsView = {};
      for (const [optKey, optVal] of Object.entries(rawNode.options)) {
        const optName = optVal.name ?? rawNode.name ?? '';
        const optStats = (optVal.stats ?? []).map((en) => {
          const res = translateStatEnToZhTw(en, dictIndex);
          return {
            en,
            zhTw: res.text,
            translated: res.translated
          };
        });
        optionsView[optKey] = {
          name: optName,
          nameZhTw: translateNameEnToZhTw(optName, dictIndex),
          iconIndex: spriteIndex?.icons[optVal.icon ?? rawNode.icon ?? ''],
          stats: optStats
        };
      }
    }

    const recipe =
      Array.isArray(rawNode.recipe) && rawNode.recipe.length > 0
        ? rawNode.recipe
        : rawNode.isNotable && rawNode.name
          ? recipeByName.get(rawNode.name)
          : undefined;
    const recipeZhTw = recipe?.map((oil) => EMOTION_ZH_TW[oil] ?? oil);

    nodeMap.set(rawNode.skill, {
      id: rawNode.skill,
      name: rawNode.name ?? '',
      nameZhTw: nodeNameZhTw,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      group: rawNode.group ?? 0,
      orbit,
      iconIndex: rawNode.icon ? spriteIndex?.icons[rawNode.icon] : undefined,
      isNotable: Boolean(rawNode.isNotable),
      isKeystone: Boolean(rawNode.isKeystone),
      isJewelSocket: Boolean(rawNode.isJewelSocket),
      isAscendancyStart: Boolean(rawNode.isAscendancyStart),
      ...(rawNode.isFreeAllocate ? { isFreeAllocate: true } : {}),
      ...(rawNode.isMultipleChoiceOption ? { isMultipleChoiceOption: true } : {}),
      ascendancyName: rawNode.ascendancyName,
      classesStart,
      classesStartZhTw,
      startAttributeLabelZhTw,
      options: optionsView,
      stats: translatedStats,
      ...(recipe ? { recipe, recipeZhTw } : {}),
      neighbors: []
    });
    neighborMap.set(rawNode.skill, new Set<number>());
  }

  // 构建双向无向边与邻接表
  const edgeSet = new Set<string>();
  const edges: Array<[number, number]> = [];

  for (const rawNode of Object.values(raw.nodes)) {
    const u = rawNode.skill;
    if (!nodeMap.has(u)) continue;
    for (const conn of rawNode.connections ?? []) {
      const v = conn.id;
      if (!nodeMap.has(v) || u === v) continue;
      const nu = nodeMap.get(u)!;
      const nv = nodeMap.get(v)!;
      neighborMap.get(u)!.add(v);
      neighborMap.get(v)!.add(u);
      // 跨升华盘的长距离连线不绘制在渲染边上（保留主职业起点到主树第一圈的 12 条短边）
      if (nu.ascendancyName !== nv.ascendancyName) continue;
      const a = Math.min(u, v);
      const b = Math.max(u, v);
      const key = `${a}:${b}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push([a, b]);
      }
    }
  }

  for (const [id, set] of neighborMap.entries()) {
    nodeMap.get(id)!.neighbors = [...set];
  }

  const classes: TreeClassMeta[] = raw.classes.map((cls, idx) => ({
    idx,
    name: cls.name,
    nameZhTw: CLASS_ZH_TW[cls.name] ?? cls.name,
    startNodeId: startNodeByClass.get(cls.name) ?? 0,
    ascendancies: (cls.ascendancies ?? []).map((asc) => ({
      name: asc.name,
      nameZhTw: ASCENDANCY_ZH_TW[asc.name] ?? asc.name
    }))
  }));

  const nodes = [...nodeMap.values()];
  let minX = raw.min_x ?? -25000;
  let maxX = raw.max_x ?? 25000;
  let minY = raw.min_y ?? -25000;
  let maxY = raw.max_y ?? 25000;

  if (nodes.length > 0 && raw.min_x === undefined) {
    minX = Math.min(...nodes.map((n) => n.x));
    maxX = Math.max(...nodes.map((n) => n.x));
    minY = Math.min(...nodes.map((n) => n.y));
    maxY = Math.max(...nodes.map((n) => n.y));
  }

  let useWebpAtlas = false;
  if (spriteIndex) {
    try {
      await Promise.all([
        access(join(repoRoot, 'data', 'assets', 'tree-icons-active.webp')),
        access(join(repoRoot, 'data', 'assets', 'tree-icons-disabled.webp'))
      ]);
      useWebpAtlas = true;
    } catch {
      useWebpAtlas = false;
    }
  }

  return {
    version: '1_0',
    bounds: { minX, maxX, minY, maxY },
    ...(spriteIndex
      ? {
          iconAtlas: {
            tileSize: spriteIndex.tileSize,
            cols: spriteIndex.cols,
            activeUrl: useWebpAtlas
              ? '/api/assets/tree-icons-active.webp'
              : '/api/assets/tree-icons-active.png',
            disabledUrl: useWebpAtlas
              ? '/api/assets/tree-icons-disabled.webp'
              : '/api/assets/tree-icons-disabled.png'
          }
        }
      : {}),
    classes,
    nodes,
    edges
  };
}
