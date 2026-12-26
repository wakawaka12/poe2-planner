import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Disc,
  Flame,
  Minus,
  Plus,
  RefreshCw,
  Search,
  X
} from 'lucide-react';
import type {
  BuildMutations,
  BuildState,
  NodePowerItem,
  NodePowerResult,
  SocketedJewelState,
  TreeMetaResponse,
  TreeNodeView
} from '@poe2-planner/shared';
import { computeNodePowerApi } from '../api';
import {
  expandCnQueryToTerms,
  formatTerm,
  matchesExpandedTerms,
  type TermScriptMode
} from '../utils/search';
import {
  computePassivePointBudget,
  DEFAULT_MAX_ASC_POINTS,
  DEFAULT_QUEST_PASSIVE_POINTS,
  simulatePathAllocation,
  validatePassiveAllocation
} from '../utils/passivePoints';
import { findShortestPathToNode, pruneDisconnectedNodes } from '../utils/treeGraph';

// 与 PoE2 游戏内及 PoB2 一致的武器套装配色：共用金、一号手红、二号手绿、三号手蓝
const WS_SHARED_COLOR = '#FFB800';
const WS1_COLOR = '#FF3B30';
const WS2_COLOR = '#00E676';
const WS3_COLOR = '#38BDF8';

// PoB2 0.26.0 (1_0) 珠宝范围半径（已乘 PassiveTreeJewelDistanceMultiplier = 0.84）
const JEWEL_RADIUS_PRESETS = [
  { key: 'small', label: '小', fullLabel: '小范围 (840)', inner: 0, outer: 840, color: '#BB6600' },
  { key: 'medium', label: '中', fullLabel: '中范围 (966)', inner: 0, outer: 966, color: '#66FFCC' },
  { key: 'large', label: '大', fullLabel: '大范围 (1092)', inner: 0, outer: 1092, color: '#3B82F6' },
  { key: 'veryLarge', label: '超大', fullLabel: '超大范围 (1260)', inner: 0, outer: 1260, color: '#C100FF' },
  { key: 'ringLarge', label: '大环', fullLabel: '受控变形·大环 (1176~1428)', inner: 1176, outer: 1428, color: '#FFCC00' },
  { key: 'ringVeryLarge', label: '超大环', fullLabel: '受控变形·超大环 (1386~1638)', inner: 1386, outer: 1638, color: '#FF6600' }
] as const;

type JewelPresetKey = (typeof JEWEL_RADIUS_PRESETS)[number]['key'];

interface PassiveTreeCanvasProps {
  xml?: string;
  treeMeta: TreeMetaResponse | null;
  buildState: BuildState | null;
  loading: boolean;
  termMode: TermScriptMode;
  onMutate: (mutations: BuildMutations) => void;
  onOpenJewelSocket: (nodeId: number) => void;
}

type WeaponSetBrush = 0 | 1 | 2 | 3;

function resolveNodeDisplay(
  node: TreeNodeView,
  className?: string,
  ascendClassName?: string
) {
  const opt =
    (className ? node.options?.[className] : undefined) ??
    (ascendClassName ? node.options?.[ascendClassName] : undefined);
  if (opt) {
    return {
      name: opt.name,
      nameZhTw: opt.nameZhTw,
      iconIndex: opt.iconIndex ?? node.iconIndex,
      stats: opt.stats,
      isClassVariant: true
    };
  }
  return {
    name: node.name,
    nameZhTw: node.nameZhTw,
    iconIndex: node.iconIndex,
    stats: node.stats,
    isClassVariant: false
  };
}

export function PassiveTreeCanvas({
  xml,
  treeMeta,
  buildState,
  loading,
  termMode,
  onMutate,
  onOpenJewelSocket
}: PassiveTreeCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [brush, setBrush] = useState<WeaponSetBrush>(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCursor, setSearchCursor] = useState(0);
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [tappedNodeId, setTappedNodeId] = useState<number | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const touchRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    moved: boolean;
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
    pinchStartDist: number;
    pinchStartScale: number;
    pinchWorldX: number;
    pinchWorldY: number;
  }>({
    mode: 'none',
    moved: false,
    startX: 0,
    startY: 0,
    origOffsetX: 0,
    origOffsetY: 0,
    pinchStartDist: 0,
    pinchStartScale: 0.032,
    pinchWorldX: 0,
    pinchWorldY: 0
  });
  const [capWarning, setCapWarning] = useState<string>('');
  const capTimerRef = useRef<number | null>(null);

  const showCapWarning = useCallback((msg: string) => {
    setCapWarning(msg);
    if (capTimerRef.current !== null) {
      window.clearTimeout(capTimerRef.current);
    }
    capTimerRef.current = window.setTimeout(() => {
      setCapWarning('');
      capTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (capTimerRef.current !== null) {
        window.clearTimeout(capTimerRef.current);
      }
    };
  }, []);

  // 节点收益热力图状态
  const [heatmapOn, setHeatmapOn] = useState(false);
  const [heatmapLoading, setHeatmapLoading] = useState(false);
  const [heatmapMetric, setHeatmapMetric] = useState<'dps' | 'ehp' | 'combined'>('dps');
  const [heatmapPerPoint, setHeatmapPerPoint] = useState(false);
  const [heatmapDist, setHeatmapDist] = useState<2 | 3>(3);
  const [heatmapResult, setHeatmapResult] = useState<NodePowerResult | null>(null);
  const [heatmapXml, setHeatmapXml] = useState('');
  const [heatmapError, setHeatmapError] = useState('');

  // 珠宝半径圆环可视化 & 最优孔位排行状态
  const [showJewelRings, setShowJewelRings] = useState(true);
  const [jewelRankOpen, setJewelRankOpen] = useState(false);
  const [jewelRankPreset, setJewelRankPreset] = useState<JewelPresetKey>('large');
  const [jewelRankOnlyAlloc, setJewelRankOnlyAlloc] = useState(false);
  const [jewelRankSort, setJewelRankSort] = useState<'allocNotables' | 'allocTotal' | 'totalNotables'>('allocNotables');
  const [previewSocketId, setPreviewSocketId] = useState<number | null>(null);

  // 相机变换：世界坐标 -> 屏幕坐标 = world * scale + offset
  const cameraRef = useRef({ offsetX: 0, offsetY: 0, scale: 0.032 });
  const lastCanvasSizeRef = useRef<{ w: number; h: number } | null>(null);
  const dragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    origOffsetX: 0,
    origOffsetY: 0
  });
  const [renderTick, setRenderTick] = useState(0);
  const atlasImagesRef = useRef<{
    active: HTMLImageElement | null;
    disabled: HTMLImageElement | null;
  }>({ active: null, disabled: null });

  // 预加载 PoE2 天赋节点图标图集（激活与未激活状态）
  useEffect(() => {
    const atlas = treeMeta?.iconAtlas;
    if (!atlas) return;
    let alive = true;
    const activeImg = new Image();
    const disabledImg = new Image();
    activeImg.onload = () => {
      if (alive) setRenderTick((t) => t + 1);
    };
    disabledImg.onload = () => {
      if (alive) setRenderTick((t) => t + 1);
    };
    activeImg.src = atlas.activeUrl;
    disabledImg.src = atlas.disabledUrl;
    atlasImagesRef.current = { active: activeImg, disabled: disabledImg };
    return () => {
      alive = false;
    };
  }, [treeMeta?.iconAtlas?.activeUrl, treeMeta?.iconAtlas?.disabledUrl]);

  const nodeById = useMemo(() => {
    const map = new Map<number, TreeNodeView>();
    for (const n of treeMeta?.nodes ?? []) {
      map.set(n.id, n);
    }
    return map;
  }, [treeMeta]);

  const allocatedSet = useMemo(
    () => new Set<number>(buildState?.tree.nodes ?? []),
    [buildState]
  );

  const hasThirdWeaponSet =
    (buildState?.weaponSetCount ?? 2) >= 3 ||
    (buildState?.tree.weaponSet3Nodes?.length ?? 0) > 0;

  useEffect(() => {
    if (!hasThirdWeaponSet && brush === 3) {
      setBrush(0);
    }
  }, [hasThirdWeaponSet, brush]);

  const weaponSetMap = useMemo(() => {
    const map = new Map<number, 1 | 2 | 3>();
    for (const id of buildState?.tree.weaponSet1Nodes ?? []) map.set(id, 1);
    for (const id of buildState?.tree.weaponSet2Nodes ?? []) map.set(id, 2);
    for (const id of buildState?.tree.weaponSet3Nodes ?? []) map.set(id, 3);
    return map;
  }, [buildState]);

  const ws1Set = useMemo(
    () => new Set<number>(buildState?.tree.weaponSet1Nodes ?? []),
    [buildState?.tree.weaponSet1Nodes]
  );

  const ws2Set = useMemo(
    () => new Set<number>(buildState?.tree.weaponSet2Nodes ?? []),
    [buildState?.tree.weaponSet2Nodes]
  );

  const ws3Set = useMemo(
    () => new Set<number>(buildState?.tree.weaponSet3Nodes ?? []),
    [buildState?.tree.weaponSet3Nodes]
  );

  const freeAllocatedSet = useMemo(
    () => new Set<number>(buildState?.tree.freeAllocatedNodes ?? []),
    [buildState?.tree.freeAllocatedNodes]
  );

  const budgetOptions = useMemo(() => {
    const pp = buildState?.tree.passivePoints;
    return {
      level: buildState?.level ?? 1,
      freeAllocatedSet,
      questPointsMax: pp?.questPointsMax ?? DEFAULT_QUEST_PASSIVE_POINTS,
      extraPoints: pp?.extraPoints ?? 0,
      extraWeaponSetPoints: pp?.extraWeaponSetPoints ?? 0,
      maxAscPoints: pp?.maxAscPoints ?? DEFAULT_MAX_ASC_POINTS
    };
  }, [buildState?.level, buildState?.tree.passivePoints, freeAllocatedSet]);

  const currentBudget = useMemo(() => {
    if (buildState?.tree.passivePoints && nodeById.size === 0) {
      return buildState.tree.passivePoints;
    }
    return computePassivePointBudget(
      allocatedSet,
      ws1Set,
      ws2Set,
      nodeById,
      budgetOptions,
      ws3Set
    );
  }, [buildState?.tree.passivePoints, allocatedSet, ws1Set, ws2Set, ws3Set, nodeById, budgetOptions]);

  const jewelByNodeId = useMemo(() => {
    const map = new Map<number, SocketedJewelState>();
    for (const j of buildState?.jewels ?? []) {
      map.set(j.nodeId, j);
    }
    return map;
  }, [buildState]);

  const activeJewelPreset = useMemo(
    () => JEWEL_RADIUS_PRESETS.find((p) => p.key === jewelRankPreset) ?? JEWEL_RADIUS_PRESETS[2],
    [jewelRankPreset]
  );

  const socketRankList = useMemo(() => {
    if (!treeMeta) return [];
    const innerSq = activeJewelPreset.inner * activeJewelPreset.inner;
    const outerSq = activeJewelPreset.outer * activeJewelPreset.outer;
    const scorableNodes = treeMeta.nodes.filter(
      (n) => !n.ascendancyName && !n.isJewelSocket && !n.classesStart?.length
    );
    const sockets = treeMeta.nodes.filter((n) => n.isJewelSocket && !n.ascendancyName);

    const rows = sockets
      .map((sock) => {
        const isAllocated = allocatedSet.has(sock.id);
        if (jewelRankOnlyAlloc && !isAllocated) return null;
        let allocNotables = 0;
        let allocSmall = 0;
        let totalNotables = 0;
        let totalSmall = 0;
        for (const n of scorableNodes) {
          const dx = n.x - sock.x;
          const dy = n.y - sock.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < innerSq || d2 > outerSq) continue;
          const on = allocatedSet.has(n.id);
          if (n.isNotable || n.isKeystone) {
            totalNotables += 1;
            if (on) allocNotables += 1;
          } else {
            totalSmall += 1;
            if (on) allocSmall += 1;
          }
        }
        const jewel = jewelByNodeId.get(sock.id);
        return {
          id: sock.id,
          x: sock.x,
          y: sock.y,
          isAllocated,
          allocNotables,
          allocSmall,
          allocTotal: allocNotables + allocSmall,
          totalNotables,
          totalAll: totalNotables + totalSmall,
          jewelName:
            jewel && jewel.itemId > 0
              ? jewel.nameZhTw || jewel.name || jewel.baseNameZhTw || jewel.baseName
              : ''
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    rows.sort((a, b) => {
      const diff = b[jewelRankSort] - a[jewelRankSort];
      if (diff !== 0) return diff;
      if (b.allocNotables !== a.allocNotables) return b.allocNotables - a.allocNotables;
      return b.totalNotables - a.totalNotables;
    });
    return rows.slice(0, 15);
  }, [treeMeta, activeJewelPreset, allocatedSet, jewelRankOnlyAlloc, jewelRankSort, jewelByNodeId]);

  const alternateStartSet = useMemo(
    () => new Set(buildState?.tree.alternateStartNodes ?? []),
    [buildState?.tree.alternateStartNodes]
  );

  const disconnectedAllowedSet = useMemo(
    () => new Set<number>(buildState?.tree.disconnectedAllowedNodes ?? []),
    [buildState?.tree.disconnectedAllowedNodes]
  );

  const rootNodeIds = useMemo(() => {
    if (!treeMeta || !buildState) return [];
    const cls = treeMeta.classes.find((c) => c.name === buildState.className);
    const rootSetLocal = new Set<number>();
    if (cls?.startNodeId) rootSetLocal.add(cls.startNodeId);
    // 升华树入口可能和主职业起点分离（包括深渊巫妖等 options 变体升华起点），纳入根校验
    for (const n of treeMeta.nodes) {
      const ascMatch =
        n.ascendancyName === buildState.ascendClassName ||
        Boolean(n.options?.[buildState.ascendClassName]);
      if (
        n.ascendancyName &&
        ascMatch &&
        (n.isAscendancyStart ||
          n.neighbors.some((nb) => {
            const nbNode = nodeById.get(nb);
            return nbNode && !nbNode.ascendancyName;
          }))
      ) {
        rootSetLocal.add(n.id);
      }
    }
    for (const altId of buildState.tree.alternateStartNodes ?? []) {
      rootSetLocal.add(altId);
    }
    for (const isoId of disconnectedAllowedSet) {
      if (allocatedSet.has(isoId)) {
        rootSetLocal.add(isoId);
      }
    }
    return [...rootSetLocal];
  }, [treeMeta, buildState, nodeById, disconnectedAllowedSet, allocatedSet]);

  const matchedIds = useMemo(() => {
    if (!treeMeta) return new Set<number>();
    const terms = expandCnQueryToTerms(searchQuery);
    if (terms.length === 0) return new Set<number>();
    const hits = new Set<number>();
    for (const n of treeMeta.nodes) {
      const disp = resolveNodeDisplay(
        n,
        buildState?.className,
        buildState?.ascendClassName
      );
      const statsText = disp.stats.map((s) => `${s.zhTw} ${s.en}`).join(' ');
      const hay = `${disp.nameZhTw} ${disp.name} ${n.ascendancyName ?? ''} ${statsText}`;
      if (matchesExpandedTerms(hay, terms)) {
        hits.add(n.id);
      }
    }
    return hits;
  }, [treeMeta, searchQuery, buildState?.className, buildState?.ascendClassName]);

  const matchedIdList = useMemo(() => [...matchedIds], [matchedIds]);

  const runHeatmap = useCallback(
    async (distOverride?: 2 | 3) => {
      if (!xml) return;
      const targetDist = distOverride ?? heatmapDist;
      setHeatmapLoading(true);
      setHeatmapError('');
      try {
        const res = await computeNodePowerApi(xml, targetDist);
        if (!res.ok) {
          setHeatmapError(res.error || '节点收益计算失败');
        } else {
          setHeatmapResult(res);
          setHeatmapXml(xml);
        }
      } catch (err) {
        setHeatmapError((err as Error).message);
      } finally {
        setHeatmapLoading(false);
      }
    },
    [xml, heatmapDist]
  );

  const nodePowerScore = useCallback(
    (item: NodePowerItem) => {
      const d = heatmapPerPoint ? item.dpsPerPointPct : item.dpsDeltaPct;
      const e = heatmapPerPoint ? item.ehpPerPointPct : item.ehpDeltaPct;
      if (heatmapMetric === 'dps') return d;
      if (heatmapMetric === 'ehp') return e;
      return d * 0.6 + e * 0.4;
    },
    [heatmapMetric, heatmapPerPoint]
  );

  const { nodePowerMap, maxHeatScore, topHeatNodes } = useMemo(() => {
    const map = new Map<number, NodePowerItem>();
    if (!heatmapOn || !heatmapResult?.nodes) {
      return { nodePowerMap: map, maxHeatScore: 1, topHeatNodes: [] as NodePowerItem[] };
    }
    let maxVal = 0;
    for (const item of heatmapResult.nodes) {
      map.set(item.id, item);
      const s = nodePowerScore(item);
      if (s > maxVal) maxVal = s;
    }
    const sorted = [...heatmapResult.nodes]
      .filter((n) => nodePowerScore(n) > 0.05)
      .sort((a, b) => nodePowerScore(b) - nodePowerScore(a))
      .slice(0, 8);
    return {
      nodePowerMap: map,
      maxHeatScore: maxVal > 0 ? maxVal : 1,
      topHeatNodes: sorted
    };
  }, [heatmapOn, heatmapResult, nodePowerScore]);

  const heatmapStale = Boolean(heatmapOn && heatmapResult && xml && heatmapXml !== xml);

  const inspectedNodeId = tappedNodeId ?? hoveredId;

  const hoverPath = useMemo(() => {
    if (inspectedNodeId === null || allocatedSet.has(inspectedNodeId)) return [];
    return findShortestPathToNode(
      rootNodeIds,
      allocatedSet,
      inspectedNodeId,
      nodeById,
      brush,
      weaponSetMap,
      disconnectedAllowedSet
    );
  }, [
    inspectedNodeId,
    allocatedSet,
    rootNodeIds,
    nodeById,
    brush,
    weaponSetMap,
    disconnectedAllowedSet
  ]);

  const hoverValidation = useMemo(() => {
    if (hoverPath.length === 0 || !buildState) return { ok: true as const };
    const { nextAllocated, nextWs1, nextWs2, nextWs3 } = simulatePathAllocation(
      allocatedSet,
      ws1Set,
      ws2Set,
      hoverPath,
      brush,
      nodeById,
      ws3Set
    );
    const nextBudget = computePassivePointBudget(
      nextAllocated,
      nextWs1,
      nextWs2,
      nodeById,
      budgetOptions,
      nextWs3
    );
    return validatePassiveAllocation(currentBudget, nextBudget, buildState.level);
  }, [hoverPath, buildState, allocatedSet, ws1Set, ws2Set, ws3Set, brush, nodeById, budgetOptions, currentBudget]);

  const centerOnWorld = useCallback((wx: number, wy: number, targetScale?: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const s = targetScale ?? cameraRef.current.scale;
    cameraRef.current = {
      scale: s,
      offsetX: rect.width / 2 - wx * s,
      offsetY: rect.height / 2 - wy * s
    };
    setRenderTick((t) => t + 1);
  }, []);

  // 初次载入时将视角定位到已点重心或职业起点；后续切换职业时自动聚焦至新职业出发点
  const initializedViewRef = useRef(false);
  const lastClassNameRef = useRef<string | null>(null);
  useEffect(() => {
    if (!treeMeta || !buildState) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!initializedViewRef.current) {
      const targetIds = buildState.tree.nodes.length
        ? buildState.tree.nodes
        : rootNodeIds;
      let cx = 0;
      let cy = 0;
      let count = 0;
      for (const id of targetIds) {
        const n = nodeById.get(id);
        if (n) {
          cx += n.x;
          cy += n.y;
          count++;
        }
      }
      if (count > 0) {
        centerOnWorld(cx / count, cy / count, 0.045);
      } else {
        centerOnWorld(0, 0, 0.03);
      }
      initializedViewRef.current = true;
      lastClassNameRef.current = buildState.className;
      return;
    }

    if (buildState.className && buildState.className !== lastClassNameRef.current) {
      lastClassNameRef.current = buildState.className;
      const cls = treeMeta.classes.find((c) => c.name === buildState.className);
      const sn = cls?.startNodeId ? nodeById.get(cls.startNodeId) : undefined;
      if (sn) {
        centerOnWorld(sn.x, sn.y, Math.max(cameraRef.current.scale, 0.085));
      }
    }
  }, [treeMeta, buildState, rootNodeIds, nodeById, centerOnWorld]);

  const focusSearchHit = (nextIndex: number) => {
    if (matchedIdList.length === 0) return;
    const idx = ((nextIndex % matchedIdList.length) + matchedIdList.length) % matchedIdList.length;
    setSearchCursor(idx);
    const node = nodeById.get(matchedIdList[idx]);
    if (node) {
      centerOnWorld(node.x, node.y, Math.max(cameraRef.current.scale, 0.14));
    }
  };

  // Canvas 主绘制循环
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || !treeMeta) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));

      const prevSize = lastCanvasSizeRef.current;
      if (prevSize && (prevSize.w !== w || prevSize.h !== h) && prevSize.w > 0 && prevSize.h > 0) {
        cameraRef.current.offsetX += (w - prevSize.w) / 2;
        cameraRef.current.offsetY += (h - prevSize.h) / 2;
      }
      lastCanvasSizeRef.current = { w, h };

      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#0B0C0A';
      ctx.fillRect(0, 0, w, h);

      // 背景精密工业网格
      const cam = cameraRef.current;
      const gridStep = Math.max(40, 2000 * cam.scale);
      ctx.strokeStyle = '#121510';
      ctx.lineWidth = 1;
      const gx0 = ((cam.offsetX % gridStep) + gridStep) % gridStep;
      const gy0 = ((cam.offsetY % gridStep) + gridStep) % gridStep;
      ctx.beginPath();
      for (let gx = gx0; gx < w; gx += gridStep) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
      }
      for (let gy = gy0; gy < h; gy += gridStep) {
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
      }
      ctx.stroke();

      const toScreenX = (wx: number) => wx * cam.scale + cam.offsetX;
      const toScreenY = (wy: number) => wy * cam.scale + cam.offsetY;

      const drawJewelCircle = (
        wx: number,
        wy: number,
        innerWorld: number,
        outerWorld: number,
        strokeColor: string,
        fillAlpha: number,
        dashed = false
      ) => {
        if (outerWorld <= 0) return;
        const sx = toScreenX(wx);
        const sy = toScreenY(wy);
        const rOut = outerWorld * cam.scale;
        const rIn = innerWorld * cam.scale;
        if (sx + rOut < -20 || sx - rOut > w + 20 || sy + rOut < -20 || sy - rOut > h + 20) {
          return;
        }
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, rOut, 0, Math.PI * 2, false);
        if (rIn > 0.5) {
          ctx.arc(sx, sy, rIn, 0, Math.PI * 2, true);
        }
        ctx.fillStyle = strokeColor;
        ctx.globalAlpha = fillAlpha;
        ctx.fill('evenodd');

        ctx.globalAlpha = 0.82;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(1.2, Math.min(2.4, 2 * cam.scale * 25));
        if (dashed) ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(sx, sy, rOut, 0, Math.PI * 2);
        ctx.stroke();
        if (rIn > 0.5) {
          ctx.beginPath();
          ctx.arc(sx, sy, rIn, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      };

      // 0. 珠宝半径圆环叠加层（位于连线与节点之下）
      if (showJewelRings) {
        for (const jewel of jewelByNodeId.values()) {
          if (jewel.itemId <= 0) continue;
          const sock = nodeById.get(jewel.nodeId);
          if (sock && (jewel.radiusOuter ?? 0) > 0) {
            const hex = jewel.radiusColor?.match(/^\^x([0-9A-Fa-f]{6})$/)?.[1];
            const ringCol = hex ? `#${hex}` : '#38BDF8';
            drawJewelCircle(
              sock.x,
              sock.y,
              jewel.radiusInner ?? 0,
              jewel.radiusOuter ?? 0,
              ringCol,
              0.08,
              false
            );
          }
          for (const fk of jewel.fromNothingKeystones ?? []) {
            const kn = nodeById.get(fk.nodeId);
            if (kn) {
              drawJewelCircle(kn.x, kn.y, 0, 840, '#C084FC', 0.09, true);
            }
          }
        }
      }

      const activePreviewId =
        previewSocketId ?? (hoveredId !== null && nodeById.get(hoveredId)?.isJewelSocket ? hoveredId : null);
      if (jewelRankOpen && activePreviewId !== null) {
        const pSock = nodeById.get(activePreviewId);
        if (pSock) {
          drawJewelCircle(
            pSock.x,
            pSock.y,
            activeJewelPreset.inner,
            activeJewelPreset.outer,
            activeJewelPreset.color,
            0.13,
            true
          );
        }
      }

      const pathSet = new Set<number>(hoverPath);

      // 1. 绘制连接边（先暗边，再已点高亮边，最后路径预览虚线；保持线宽显著细于节点图标）
      ctx.lineWidth = Math.max(1, Math.min(4.5, 10 * cam.scale));
      ctx.strokeStyle = '#252922';
      ctx.beginPath();
      for (const [a, b] of treeMeta.edges) {
        const na = nodeById.get(a);
        const nb = nodeById.get(b);
        if (!na || !nb) continue;
        const x1 = toScreenX(na.x);
        const y1 = toScreenY(na.y);
        const x2 = toScreenX(nb.x);
        const y2 = toScreenY(nb.y);
        if (
          (x1 < -50 && x2 < -50) ||
          (x1 > w + 50 && x2 > w + 50) ||
          (y1 < -50 && y2 < -50) ||
          (y1 > h + 50 && y2 > h + 50)
        ) {
          continue;
        }
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();

      // 已点亮连线
      const rootSet = new Set(rootNodeIds);
      for (const [a, b] of treeMeta.edges) {
        const aOn = allocatedSet.has(a) || rootSet.has(a);
        const bOn = allocatedSet.has(b) || rootSet.has(b);
        if (!aOn || !bOn) continue;
        const na = nodeById.get(a);
        const nb = nodeById.get(b);
        if (!na || !nb) continue;

        const ma = weaponSetMap.get(a) ?? 0;
        const mb = weaponSetMap.get(b) ?? 0;
        const mode =
          ma === 3 || mb === 3 ? 3 : ma === 2 || mb === 2 ? 2 : ma === 1 || mb === 1 ? 1 : 0;

        ctx.strokeStyle =
          mode === 1
            ? WS1_COLOR
            : mode === 2
              ? WS2_COLOR
              : mode === 3
                ? WS3_COLOR
                : WS_SHARED_COLOR;
        ctx.lineWidth = Math.max(1.8, Math.min(7, 16 * cam.scale));
        ctx.beginPath();
        ctx.moveTo(toScreenX(na.x), toScreenY(na.y));
        ctx.lineTo(toScreenX(nb.x), toScreenY(nb.y));
        ctx.stroke();
      }

      // 悬停预览路径连线
      if (hoverPath.length > 0) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = !hoverValidation.ok
          ? 'rgba(255, 59, 48, 0.55)'
          : brush === 1
            ? WS1_COLOR
            : brush === 2
              ? WS2_COLOR
              : brush === 3
                ? WS3_COLOR
                : WS_SHARED_COLOR;
        ctx.lineWidth = Math.max(1.6, Math.min(6, 14 * cam.scale));
        for (const pid of hoverPath) {
          const pn = nodeById.get(pid);
          if (!pn) continue;
          for (const nbId of pn.neighbors) {
            if (allocatedSet.has(nbId) || rootSet.has(nbId) || pathSet.has(nbId)) {
              const nb = nodeById.get(nbId);
              if (!nb) continue;
              ctx.beginPath();
              ctx.moveTo(toScreenX(pn.x), toScreenY(pn.y));
              ctx.lineTo(toScreenX(nb.x), toScreenY(nb.y));
              ctx.stroke();
            }
          }
        }
        ctx.restore();
      }

      // 2. 绘制节点（缩放足够清晰时叠绘 PoE2 官方圆形图标，缩小时 LOD 退回高对比色点）
      const atlasMeta = treeMeta.iconAtlas;
      const activeAtlasImg = atlasImagesRef.current.active;
      const disabledAtlasImg = atlasImagesRef.current.disabled;

      for (const n of treeMeta.nodes) {
        const sx = toScreenX(n.x);
        const sy = toScreenY(n.y);
        if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;

        const isClassStart = Boolean(n.classesStart && n.classesStart.length > 0);
        const baseRadius = isClassStart
          ? 105
          : n.isKeystone
            ? 92
            : n.isNotable || n.isJewelSocket
              ? 68
              : 48;
        const r = Math.max(2.2, baseRadius * cam.scale);

        const isAlloc = allocatedSet.has(n.id) || rootSet.has(n.id);
        const isPath = pathSet.has(n.id);
        const isHit = matchedIds.has(n.id);
        const isHover = hoveredId === n.id;
        const wsMode = weaponSetMap.get(n.id) ?? 0;
        const heatItem = heatmapOn ? nodePowerMap.get(n.id) : undefined;
        const heatScore = heatItem ? nodePowerScore(heatItem) : 0;

        // 节点收益热力光环
        if (heatItem && heatScore > 0.05 && !isAlloc) {
          const ratio = Math.min(1, heatScore / maxHeatScore);
          const ringColor =
            heatmapMetric === 'ehp'
              ? `rgba(0, 230, 118, ${0.28 + ratio * 0.65})`
              : heatmapMetric === 'combined'
                ? `rgba(56, 189, 248, ${0.28 + ratio * 0.65})`
                : ratio >= 0.6
                  ? `rgba(255, 87, 34, ${0.38 + ratio * 0.58})`
                  : `rgba(255, 184, 0, ${0.26 + ratio * 0.55})`;
          ctx.beginPath();
          ctx.arc(sx, sy, r + 3 + ratio * 4, 0, Math.PI * 2);
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = Math.max(2, 1.8 + ratio * 3.5);
          ctx.stroke();
        }

        // 额外解锁的跨职业起点外圈标记（如 Split Personality）
        if (alternateStartSet.has(n.id)) {
          ctx.beginPath();
          ctx.arc(sx, sy, r + 6, 0, Math.PI * 2);
          ctx.strokeStyle = '#00E676';
          ctx.lineWidth = Math.max(2, 2.5);
          ctx.stroke();
        }

        // 搜索高亮外框
        if (isHit) {
          ctx.beginPath();
          ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
          ctx.strokeStyle = '#00E676';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        const resolvedIconIdx =
          n.options && (buildState?.className || buildState?.ascendClassName)
            ? resolveNodeDisplay(
                n,
                buildState?.className,
                buildState?.ascendClassName
              ).iconIndex
            : n.iconIndex;

        const socketedJewel = n.isJewelSocket ? jewelByNodeId.get(n.id) : undefined;
        const hasJewelItem = Boolean(socketedJewel && socketedJewel.itemId > 0);

        const useAtlasIcon =
          !isClassStart &&
          !n.isJewelSocket &&
          resolvedIconIdx !== undefined &&
          atlasMeta !== undefined &&
          r >= 4.5;
        const atlasImg = isAlloc || isPath ? activeAtlasImg : disabledAtlasImg;
        const atlasReady = Boolean(
          useAtlasIcon && atlasImg && atlasImg.complete && atlasImg.naturalWidth > 0
        );

        if (atlasReady && atlasMeta && resolvedIconIdx !== undefined && atlasImg) {
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fillStyle = isAlloc ? '#141713' : '#0B0C0A';
          ctx.fill();

          const col = resolvedIconIdx % atlasMeta.cols;
          const row = Math.floor(resolvedIconIdx / atlasMeta.cols);
          ctx.save();
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(1, r - 0.8), 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(
            atlasImg,
            col * atlasMeta.tileSize,
            row * atlasMeta.tileSize,
            atlasMeta.tileSize,
            atlasMeta.tileSize,
            sx - r,
            sy - r,
            r * 2,
            r * 2
          );
          ctx.restore();

          const ringWidth = Math.max(1.4, Math.min(3.5, r * 0.13));
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          if (isHover) {
            ctx.strokeStyle = '#FFB800';
            ctx.lineWidth = ringWidth + 0.8;
          } else if (isAlloc) {
            ctx.strokeStyle =
              wsMode === 1
                ? WS1_COLOR
                : wsMode === 2
                  ? WS2_COLOR
                  : wsMode === 3
                    ? WS3_COLOR
                    : WS_SHARED_COLOR;
            ctx.lineWidth = n.isKeystone || n.isNotable ? ringWidth + 0.6 : ringWidth;
          } else if (isPath) {
            ctx.strokeStyle = !hoverValidation.ok
              ? 'rgba(255, 59, 48, 0.65)'
              : brush === 1
                ? WS1_COLOR
                : brush === 2
                  ? WS2_COLOR
                  : brush === 3
                    ? WS3_COLOR
                    : WS_SHARED_COLOR;
            ctx.lineWidth = ringWidth;
          } else {
            ctx.strokeStyle = n.isKeystone
              ? '#8B6B16'
              : n.isNotable
                ? '#4A5243'
                : '#2C3128';
            ctx.lineWidth = n.isKeystone ? ringWidth : Math.max(1, ringWidth * 0.75);
          }
          ctx.stroke();
          continue;
        }

        ctx.beginPath();
        if (n.isJewelSocket) {
          const dr = r * 1.15;
          ctx.moveTo(sx, sy - dr);
          ctx.lineTo(sx + dr, sy);
          ctx.lineTo(sx, sy + dr);
          ctx.lineTo(sx - dr, sy);
          ctx.closePath();
        } else {
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
        }

        if (isAlloc) {
          ctx.fillStyle = hasJewelItem
            ? '#00E5FF'
            : n.isJewelSocket
              ? '#152428'
              : wsMode === 1
                ? WS1_COLOR
                : wsMode === 2
                  ? WS2_COLOR
                  : wsMode === 3
                    ? WS3_COLOR
                    : WS_SHARED_COLOR;
          ctx.fill();
          ctx.strokeStyle = n.isJewelSocket && !hasJewelItem ? WS_SHARED_COLOR : '#0B0C0A';
          ctx.lineWidth = n.isJewelSocket && !hasJewelItem ? 1.8 : 1;
          ctx.stroke();
        } else if (isPath) {
          ctx.fillStyle = '#2A2F24';
          ctx.fill();
          ctx.strokeStyle = !hoverValidation.ok
            ? 'rgba(255, 59, 48, 0.65)'
            : brush === 1
              ? WS1_COLOR
              : brush === 2
                ? WS2_COLOR
                : brush === 3
                  ? WS3_COLOR
                  : WS_SHARED_COLOR;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else {
          ctx.fillStyle = n.isKeystone
            ? '#241F14'
            : n.isNotable
              ? '#1C2018'
              : n.isJewelSocket
                ? '#152024'
                : '#131611';
          ctx.fill();
          ctx.strokeStyle = isHover
            ? '#FFB800'
            : n.isKeystone
              ? '#8B6B16'
              : n.isNotable
                ? '#4A5243'
                : '#2C3128';
          ctx.lineWidth = isHover ? 2 : 1;
          ctx.stroke();
        }
      }

      // 3. 绘制 6 大职业出发点高亮环与工业风中文职业标识牌
      const currentClassMeta = treeMeta.classes.find(
        (c) => c.name === buildState?.className
      );
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (const n of treeMeta.nodes) {
        if (!n.classesStart || n.classesStart.length === 0) continue;
        const sx = toScreenX(n.x);
        const sy = toScreenY(n.y);
        if (sx < -140 || sx > w + 140 || sy < -80 || sy > h + 80) continue;

        const r = Math.max(2.2, 105 * cam.scale);
        const isCurrentStart = rootSet.has(n.id);

        if (isCurrentStart) {
          ctx.beginPath();
          ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
          ctx.strokeStyle = '#FFB800';
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(sx, sy, r + 9, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 184, 0, 0.35)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        const startLabels = (n.classesStartZhTw ?? n.classesStart).map((lbl) =>
          formatTerm(lbl, termMode)
        );
        const activeLabel = currentClassMeta
          ? formatTerm(currentClassMeta.nameZhTw, termMode)
          : '';
        const badgeText =
          isCurrentStart && activeLabel
            ? startLabels.length > 1
              ? `▶ ${activeLabel} (${startLabels.join('/')})`
              : `▶ ${activeLabel}`
            : startLabels.join(' / ');

        const textW = ctx.measureText(badgeText).width;
        const padX = 7;
        const boxW = textW + padX * 2;
        const boxH = 20;
        const boxX = sx - boxW / 2;
        const boxY = sy + r + 10;

        ctx.fillStyle = isCurrentStart ? '#111310' : 'rgba(17, 19, 16, 0.92)';
        ctx.fillRect(boxX, boxY, boxW, boxH);
        ctx.strokeStyle = isCurrentStart ? '#FFB800' : '#363C31';
        ctx.lineWidth = isCurrentStart ? 1.5 : 1;
        ctx.strokeRect(boxX, boxY, boxW, boxH);

        ctx.fillStyle = isCurrentStart ? '#FFB800' : '#9DA596';
        ctx.fillText(badgeText, sx, boxY + boxH / 2 + 0.5);
      }

      ctx.restore();
    };

    draw();

    const ro = new ResizeObserver(() => draw());
    ro.observe(container);
    return () => ro.disconnect();
  }, [
    treeMeta,
    nodeById,
    allocatedSet,
    weaponSetMap,
    rootNodeIds,
    matchedIds,
    hoveredId,
    hoverPath,
    hoverValidation.ok,
    brush,
    jewelByNodeId,
    showJewelRings,
    jewelRankOpen,
    previewSocketId,
    activeJewelPreset,
    buildState?.className,
    treeMeta?.classes,
    termMode,
    renderTick
  ]);

  const pickNodeAtScreen = (sx: number, sy: number, touch = false): TreeNodeView | null => {
    if (!treeMeta) return null;
    const cam = cameraRef.current;
    const wx = (sx - cam.offsetX) / cam.scale;
    const wy = (sy - cam.offsetY) / cam.scale;
    const hitRadiusWorld = touch
      ? Math.max(125, 24 / cam.scale)
      : Math.max(95, 16 / cam.scale);

    let best: TreeNodeView | null = null;
    let bestDist = hitRadiusWorld * hitRadiusWorld;

    for (const n of treeMeta.nodes) {
      const dx = n.x - wx;
      const dy = n.y - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDist) {
        bestDist = d2;
        best = n;
      }
    }
    return best;
  };

  const handleNodeClick = (node: TreeNodeView) => {
    if (!buildState || loading) return;
    if (node.classesStart && node.classesStart.length > 0) return;

    const nextAllocated = new Set(allocatedSet);
    const nextWs1 = new Set(buildState.tree.weaponSet1Nodes);
    const nextWs2 = new Set(buildState.tree.weaponSet2Nodes);
    const nextWs3 = new Set(buildState.tree.weaponSet3Nodes ?? []);

    if (nextAllocated.has(node.id)) {
      if (node.isJewelSocket) {
        onOpenJewelSocket(node.id);
        return;
      }
      // 取消该节点，并用 BFS 自动剪除孤立分支（允许在超点时自由回退）
      setCapWarning('');
      nextAllocated.delete(node.id);
      const pruneRoots = rootNodeIds.filter((rid) => nextAllocated.has(rid) || !disconnectedAllowedSet.has(rid));
      const pruned = pruneDisconnectedNodes(pruneRoots, nextAllocated, nodeById);
      const finalNodes = [...pruned];
      onMutate({
        tree: {
          nodes: finalNodes,
          weaponSet1Nodes: [...nextWs1].filter((id) => pruned.has(id)),
          weaponSet2Nodes: [...nextWs2].filter((id) => pruned.has(id)),
          weaponSet3Nodes: [...nextWs3].filter((id) => pruned.has(id))
        }
      });
    } else {
      // 沿 BFS 最短路径分配到当前画笔模式，并校验点数上限
      const path = findShortestPathToNode(
        rootNodeIds,
        nextAllocated,
        node.id,
        nodeById,
        brush,
        weaponSetMap,
        disconnectedAllowedSet
      );
      if (path.length === 0) return;

      const sim = simulatePathAllocation(
        nextAllocated,
        nextWs1,
        nextWs2,
        path,
        brush,
        nodeById,
        nextWs3
      );
      const nextBudget = computePassivePointBudget(
        sim.nextAllocated,
        sim.nextWs1,
        sim.nextWs2,
        nodeById,
        budgetOptions,
        sim.nextWs3
      );
      const validation = validatePassiveAllocation(
        currentBudget,
        nextBudget,
        buildState.level
      );
      if (!validation.ok) {
        showCapWarning(validation.reason || '已达到当前天赋点数上限');
        return;
      }

      setCapWarning('');
      onMutate({
        tree: {
          nodes: [...sim.nextAllocated],
          weaponSet1Nodes: [...sim.nextWs1],
          weaponSet2Nodes: [...sim.nextWs2],
          weaponSet3Nodes: [...sim.nextWs3]
        }
      });
    }
  };

  const hoveredNode = hoveredId !== null ? nodeById.get(hoveredId) ?? null : null;
  const hoveredDisp = hoveredNode
    ? resolveNodeDisplay(hoveredNode, buildState?.className, buildState?.ascendClassName)
    : null;
  const tappedNode = tappedNodeId !== null ? nodeById.get(tappedNodeId) ?? null : null;
  const tappedDisp = tappedNode
    ? resolveNodeDisplay(tappedNode, buildState?.className, buildState?.ascendClassName)
    : null;

  const zoomAtCanvasCenter = (factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const cam = cameraRef.current;
    const nextScale = Math.max(0.012, Math.min(0.6, cam.scale * factor));
    const wx = (cx - cam.offsetX) / cam.scale;
    const wy = (cy - cam.offsetY) / cam.scale;
    cameraRef.current = {
      scale: nextScale,
      offsetX: cx - wx * nextScale,
      offsetY: cy - wy * nextScale
    };
    setRenderTick((t) => t + 1);
  };

  return (
    <main className="flex-1 relative bg-[#0B0C0A] overflow-hidden select-none">
      {/* 顶部控制条：简搜繁定位 + 武器套装画笔 + 视角复位 */}
      <div className="absolute top-2 left-2 right-2 sm:top-3 sm:left-3 sm:right-3 z-20 flex items-center justify-between gap-1.5 sm:gap-2 pointer-events-none flex-wrap">
        <div className="w-full sm:w-auto flex items-center gap-1.5 bg-[#111310] border border-[#252922] px-2.5 py-1.5 pointer-events-auto">
          <Search className="w-3.5 h-3.5 text-[#8E9587] shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matchedIdList.length > 0) {
                focusSearchHit(searchCursor + 1);
              }
            }}
            placeholder="简搜繁定位天赋，如 闪电伤害 / 暴伤..."
            className="w-full sm:w-52 bg-transparent text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none min-w-0"
          />
          {searchQuery.trim() && (
            <div className="flex items-center gap-1 text-[11px] text-[#00E676] pl-2 border-l border-[#252922] whitespace-nowrap shrink-0">
              <span>{matchedIdList.length} 命中</span>
              {matchedIdList.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => focusSearchHit(searchCursor - 1)}
                    className="p-0.5 hover:text-[#FFB800] cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => focusSearchHit(searchCursor + 1)}
                    className="p-0.5 hover:text-[#FFB800] cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto max-w-full overflow-x-auto no-scrollbar">
          <div className="flex items-center bg-[#111310] border border-[#252922] text-xs whitespace-nowrap">
            <span className="px-2 py-1.5 text-[11px] text-[#8E9587] border-r border-[#252922]">
              画笔
            </span>
            <button
              type="button"
              onClick={() => setBrush(0)}
              className={`px-2 py-1.5 cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                brush === 0
                  ? 'bg-[#171A15] text-[#FFB800]'
                  : 'text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              <span className="w-2 h-2 bg-[#FFB800] shrink-0" />
              共用
            </button>
            <button
              type="button"
              onClick={() => setBrush(1)}
              className={`px-2 py-1.5 border-l border-[#252922] cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                brush === 1
                  ? 'bg-[#241212] text-[#FF3B30] font-semibold'
                  : 'text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              <span className="w-2 h-2 bg-[#FF3B30] shrink-0" />
              一号手 ({currentBudget.weaponSet1Used}/{currentBudget.maxWeaponSetPoints})
            </button>
            <button
              type="button"
              onClick={() => setBrush(2)}
              className={`px-2 py-1.5 border-l border-[#252922] cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                brush === 2
                  ? 'bg-[#0F1E16] text-[#00E676] font-semibold'
                  : 'text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              <span className="w-2 h-2 bg-[#00E676] shrink-0" />
              二号手 ({currentBudget.weaponSet2Used}/{currentBudget.maxWeaponSetPoints})
            </button>
            {hasThirdWeaponSet && (
              <button
                type="button"
                onClick={() => setBrush(3)}
                title="决斗者升华「Manifold Master」解锁的第三套武器天赋画笔"
                className={`px-2 py-1.5 border-l border-[#252922] cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  brush === 3
                    ? 'bg-[#10202C] text-[#38BDF8] font-semibold'
                    : 'text-[#8E9587] hover:text-[#E6E8E3]'
                }`}
              >
                <span className="w-2 h-2 bg-[#38BDF8] shrink-0" />
                三号手 ({currentBudget.weaponSet3Used ?? 0}/{currentBudget.maxWeaponSetPoints})
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={heatmapLoading || !xml}
            onClick={() => {
              if (!heatmapOn) {
                setHeatmapOn(true);
                if (!heatmapResult || heatmapXml !== xml) {
                  void runHeatmap();
                }
              } else {
                setHeatmapOn(false);
              }
            }}
            className={`border px-2.5 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              heatmapOn
                ? 'bg-[#261B0E] border-[#FFB800] text-[#FFB800] font-semibold'
                : 'bg-[#111310] border-[#252922] text-[#8E9587] hover:text-[#FFB800] hover:border-[#FFB800]'
            }`}
          >
            {heatmapLoading ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Flame className="w-3.5 h-3.5 shrink-0" />
            )}
            {heatmapLoading ? '计算热力中...' : '收益热力图'}
          </button>

          <button
            type="button"
            onClick={() => {
              setJewelRankOpen((v) => !v);
              if (heatmapOn) setHeatmapOn(false);
            }}
            className={`border px-2.5 py-1.5 text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              jewelRankOpen
                ? 'bg-[#10202C] border-[#38BDF8] text-[#38BDF8] font-semibold'
                : 'bg-[#111310] border-[#252922] text-[#8E9587] hover:text-[#38BDF8] hover:border-[#38BDF8]'
            }`}
          >
            <Disc className="w-3.5 h-3.5 shrink-0" />
            珠宝范围
          </button>

          <button
            type="button"
            onClick={() => {
              const sid = rootNodeIds[0];
              const sn = sid ? nodeById.get(sid) : undefined;
              centerOnWorld(sn?.x ?? 0, sn?.y ?? 0, 0.085);
            }}
            className="bg-[#111310] border border-[#252922] px-2.5 py-1.5 text-xs text-[#8E9587] hover:text-[#FFB800] hover:border-[#FFB800] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5 shrink-0" />
            聚焦起点
          </button>
        </div>

        {/* 天赋点数实时预算栏（跟随角色等级 + 剧情24点 + 一/二号手上限24点 + 升华8点） */}
        {buildState && (
          <div className="w-full flex items-center justify-between gap-2 flex-wrap pointer-events-none">
            <div className="pointer-events-auto flex items-center flex-wrap gap-1.5 bg-[#111310]/95 border border-[#252922] px-2.5 py-1 text-[11px]">
              <span
                title={`常规天赋上限 = Lv.${buildState.level} 升级(${Math.max(0, buildState.level - 1)}) + 剧情(${currentBudget.questPointsMax})${
                  currentBudget.extraPoints > 0 ? ` + 额外(${currentBudget.extraPoints})` : ''
                }；常规已用 = 共用(${currentBudget.sharedUsed}) + max(一号手, 二号手${
                  hasThirdWeaponSet ? ', 三号手' : ''
                })`}
                className={`px-1.5 py-0.5 border font-medium ${
                  currentBudget.regularUsed > currentBudget.maxRegularPoints
                    ? 'border-[#FF3B30] bg-[#241212] text-[#FF3B30]'
                    : 'border-[#2D3329] bg-[#161914] text-[#E6E8E3]'
                }`}
              >
                常规天赋{' '}
                <span className="font-semibold">
                  {currentBudget.regularUsed} / {currentBudget.maxRegularPoints}
                </span>
                <span className="ml-1 text-[10px] text-[#8E9587]">
                  (Lv.{buildState.level}+{currentBudget.questPointsMax}剧情)
                </span>
              </span>

              <span
                title="一号手武器套装天赋点数（红）"
                className={`px-1.5 py-0.5 border ${
                  currentBudget.weaponSet1Used > currentBudget.maxWeaponSetPoints
                    ? 'border-[#FF3B30] bg-[#2C1212] text-[#FF3B30] font-semibold'
                    : 'border-[#4D2020] bg-[#1C1111] text-[#FF3B30]'
                }`}
              >
                一号手 {currentBudget.weaponSet1Used}/{currentBudget.maxWeaponSetPoints}
              </span>

              <span
                title="二号手武器套装天赋点数（绿）"
                className={`px-1.5 py-0.5 border ${
                  currentBudget.weaponSet2Used > currentBudget.maxWeaponSetPoints
                    ? 'border-[#FF3B30] bg-[#2C1212] text-[#FF3B30] font-semibold'
                    : 'border-[#1E442A] bg-[#0F1C14] text-[#00E676]'
                }`}
              >
                二号手 {currentBudget.weaponSet2Used}/{currentBudget.maxWeaponSetPoints}
              </span>

              {hasThirdWeaponSet && (
                <span
                  title="三号手武器套装天赋点数（蓝）"
                  className={`px-1.5 py-0.5 border ${
                    (currentBudget.weaponSet3Used ?? 0) > currentBudget.maxWeaponSetPoints
                      ? 'border-[#FF3B30] bg-[#2C1212] text-[#FF3B30] font-semibold'
                      : 'border-[#1C4761] bg-[#0F1C26] text-[#38BDF8]'
                  }`}
                >
                  三号手 {currentBudget.weaponSet3Used ?? 0}/{currentBudget.maxWeaponSetPoints}
                </span>
              )}

              <span
                title="升华天赋点上限为 8 点"
                className={`px-1.5 py-0.5 border ${
                  currentBudget.ascUsed > currentBudget.maxAscPoints
                    ? 'border-[#FF3B30] bg-[#241212] text-[#FF3B30] font-semibold'
                    : 'border-[#4A3B14] bg-[#1C180D] text-[#FFB800]'
                }`}
              >
                升华 {currentBudget.ascUsed}/{currentBudget.maxAscPoints}
              </span>
            </div>

            {capWarning && (
              <div className="pointer-events-auto flex items-center gap-1.5 bg-[#241212] border border-[#FF3B30] px-2.5 py-1 text-[11px] text-[#FF6B63]">
                <AlertTriangle className="w-3.5 h-3.5 text-[#FF3B30] shrink-0" />
                <span>{capWarning}</span>
                <button
                  type="button"
                  onClick={() => setCapWarning('')}
                  className="ml-1 hover:text-[#FFB800] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 热力图控制条 */}
      {heatmapOn && (
        <div className="absolute top-[74px] right-3 z-20 bg-[#111310]/95 border border-[#FFB800]/50 px-2.5 py-1.5 flex items-center flex-wrap gap-2 text-[11px]">
          <div className="flex border border-[#252922] bg-[#0B0C0A]">
            {(
              [
                { k: 'dps', label: 'DPS' },
                { k: 'ehp', label: 'EHP' },
                { k: 'combined', label: '综合' }
              ] as const
            ).map((m, idx) => (
              <button
                key={m.k}
                type="button"
                onClick={() => setHeatmapMetric(m.k)}
                className={`px-2 py-0.5 cursor-pointer ${
                  idx > 0 ? 'border-l border-[#252922]' : ''
                } ${
                  heatmapMetric === m.k
                    ? 'bg-[#FFB800] text-[#0B0C0A] font-semibold'
                    : 'text-[#8E9587] hover:text-[#E6E8E3]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setHeatmapPerPoint((v) => !v)}
            className={`px-2 py-0.5 border cursor-pointer ${
              heatmapPerPoint
                ? 'border-[#00E676] text-[#00E676] bg-[#122016]'
                : 'border-[#252922] text-[#8E9587] hover:text-[#E6E8E3]'
            }`}
          >
            {heatmapPerPoint ? '每点均摊' : '单点总收益'}
          </button>

          <button
            type="button"
            disabled={heatmapLoading}
            onClick={() => {
              const nextDist: 2 | 3 = heatmapDist === 3 ? 2 : 3;
              setHeatmapDist(nextDist);
              void runHeatmap(nextDist);
            }}
            className="px-2 py-0.5 border border-[#252922] text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
          >
            半径 ≤{heatmapDist}
          </button>

          {heatmapResult && (
            <span className="text-[10px] text-[#8E9587]">
              已评估 {heatmapResult.evaluatedCount} 点 ({heatmapResult.durationMs}ms)
            </span>
          )}

          {heatmapStale && (
            <button
              type="button"
              disabled={heatmapLoading}
              onClick={() => void runHeatmap()}
              className="px-2 py-0.5 bg-[#FFB800] text-[#0B0C0A] font-semibold cursor-pointer"
            >
              重新计算
            </button>
          )}

          {heatmapError && <span className="text-[#FF3B30]">{heatmapError}</span>}
        </div>
      )}

      {/* 珠宝圆环 & 最优孔位排行面板 */}
      {jewelRankOpen && (
        <div className="absolute top-[74px] right-3 z-20 w-[300px] max-w-[calc(100vw-24px)] bg-[#111310]/95 border border-[#38BDF8]/50 p-2.5 text-[11px] space-y-2 shadow-2xl">
          <div className="flex items-center justify-between gap-2 border-b border-[#252922] pb-1.5">
            <div className="flex items-center gap-1.5 text-[#38BDF8] font-semibold">
              <Disc className="w-3.5 h-3.5" />
              <span>珠宝圆环 &amp; 最优孔位排行</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setJewelRankOpen(false);
                setPreviewSocketId(null);
              }}
              className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1">
            {JEWEL_RADIUS_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setJewelRankPreset(p.key)}
                title={p.fullLabel}
                className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                  jewelRankPreset === p.key
                    ? 'bg-[#38BDF8] text-[#0B0C0A] border-[#38BDF8] font-semibold'
                    : 'bg-[#0B0C0A] text-[#8E9587] border-[#252922] hover:text-[#E6E8E3]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-1 text-[10px]">
            <div className="flex border border-[#252922] bg-[#0B0C0A]">
              {(
                [
                  { k: 'allocNotables', label: '已点核心' },
                  { k: 'allocTotal', label: '已点总数' },
                  { k: 'totalNotables', label: '全核心' }
                ] as const
              ).map((s, idx) => (
                <button
                  key={s.k}
                  type="button"
                  onClick={() => setJewelRankSort(s.k)}
                  className={`px-1.5 py-0.5 cursor-pointer ${
                    idx > 0 ? 'border-l border-[#252922]' : ''
                  } ${
                    jewelRankSort === s.k
                      ? 'bg-[#FFB800] text-[#0B0C0A] font-semibold'
                      : 'text-[#8E9587] hover:text-[#E6E8E3]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setJewelRankOnlyAlloc((v) => !v)}
              className={`px-1.5 py-0.5 border cursor-pointer ${
                jewelRankOnlyAlloc
                  ? 'border-[#00E676] text-[#00E676] bg-[#122016]'
                  : 'border-[#252922] text-[#8E9587] hover:text-[#E6E8E3]'
              }`}
            >
              仅已点孔
            </button>
          </div>

          <label className="flex items-center justify-between text-[10px] text-[#8E9587] cursor-pointer">
            <span>画布显示已镶嵌珠宝范围圆环</span>
            <input
              type="checkbox"
              checked={showJewelRings}
              onChange={(e) => setShowJewelRings(e.target.checked)}
              className="accent-[#38BDF8]"
            />
          </label>

          <div className="max-h-[230px] overflow-y-auto space-y-1 pr-0.5">
            {socketRankList.map((row, idx) => (
              <div
                key={row.id}
                onMouseEnter={() => setPreviewSocketId(row.id)}
                onMouseLeave={() => setPreviewSocketId((cur) => (cur === row.id ? null : cur))}
                onClick={() => {
                  setPreviewSocketId(row.id);
                  centerOnWorld(row.x, row.y, Math.max(cameraRef.current.scale, 0.095));
                }}
                className={`p-1.5 border cursor-pointer flex items-center justify-between gap-2 ${
                  previewSocketId === row.id
                    ? 'bg-[#132230] border-[#38BDF8]'
                    : 'bg-[#0E100D] border-[#252922] hover:border-[#363C31]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono text-[#8E9587]">#{idx + 1}</span>
                    <span
                      className={`px-1 text-[9px] border ${
                        row.isAllocated
                          ? 'border-[#00E676]/50 bg-[#122016] text-[#00E676]'
                          : 'border-[#363C31] bg-[#171A15] text-[#8E9587]'
                      }`}
                    >
                      {row.isAllocated ? '已点' : '未点'}
                    </span>
                    <span className="text-[10px] text-[#E6E8E3] truncate">
                      已点核心 <strong className="text-[#FFB800]">{row.allocNotables}</strong> / 总{' '}
                      {row.totalNotables}
                    </span>
                  </div>
                  <div className="text-[9px] text-[#8E9587] truncate mt-0.5">
                    已点小点 {row.allocSmall} · 全节点 {row.totalAll}
                    {row.jewelName ? ` · [${formatTerm(row.jewelName, termMode)}]` : ''}
                  </div>
                </div>

                {row.isAllocated && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenJewelSocket(row.id);
                    }}
                    className="px-1.5 py-0.5 text-[10px] border border-[#FFB800]/60 text-[#FFB800] hover:bg-[#FFB800] hover:text-[#0B0C0A] shrink-0 cursor-pointer"
                  >
                    插槽
                  </button>
                )}
              </div>
            ))}
            {socketRankList.length === 0 && (
              <div className="text-center py-2 text-[#8E9587]">当前过滤下无可用珠宝孔</div>
            )}
          </div>
        </div>
      )}

      {/* Canvas 画布（支持桌面鼠标及手机单指平移 / 双指捏合缩放 / 点按查看） */}
      <div ref={containerRef} className="w-full h-full">
        <canvas
          ref={canvasRef}
          className="w-full h-full block cursor-crosshair touch-none"
          onTouchStart={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const cam = cameraRef.current;
            if (e.touches.length === 1) {
              const t = e.touches[0];
              touchRef.current = {
                ...touchRef.current,
                mode: 'pan',
                moved: false,
                startX: t.clientX,
                startY: t.clientY,
                origOffsetX: cam.offsetX,
                origOffsetY: cam.offsetY
              };
            } else if (e.touches.length >= 2) {
              const t1 = e.touches[0];
              const t2 = e.touches[1];
              const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
              const mx = (t1.clientX + t2.clientX) / 2 - rect.left;
              const my = (t1.clientY + t2.clientY) / 2 - rect.top;
              touchRef.current = {
                ...touchRef.current,
                mode: 'pinch',
                moved: true,
                pinchStartDist: dist,
                pinchStartScale: cam.scale,
                pinchWorldX: (mx - cam.offsetX) / cam.scale,
                pinchWorldY: (my - cam.offsetY) / cam.scale
              };
            }
          }}
          onTouchMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (touchRef.current.mode === 'pan' && e.touches.length === 1) {
              const t = e.touches[0];
              const dx = t.clientX - touchRef.current.startX;
              const dy = t.clientY - touchRef.current.startY;
              if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
                touchRef.current.moved = true;
              }
              cameraRef.current.offsetX = touchRef.current.origOffsetX + dx;
              cameraRef.current.offsetY = touchRef.current.origOffsetY + dy;
              setRenderTick((n) => n + 1);
            } else if (e.touches.length >= 2) {
              const t1 = e.touches[0];
              const t2 = e.touches[1];
              const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
              const mx = (t1.clientX + t2.clientX) / 2 - rect.left;
              const my = (t1.clientY + t2.clientY) / 2 - rect.top;
              if (touchRef.current.mode !== 'pinch') {
                const cam = cameraRef.current;
                touchRef.current.mode = 'pinch';
                touchRef.current.moved = true;
                touchRef.current.pinchStartDist = dist;
                touchRef.current.pinchStartScale = cam.scale;
                touchRef.current.pinchWorldX = (mx - cam.offsetX) / cam.scale;
                touchRef.current.pinchWorldY = (my - cam.offsetY) / cam.scale;
                return;
              }
              const nextScale = Math.max(
                0.012,
                Math.min(
                  0.6,
                  touchRef.current.pinchStartScale * (dist / touchRef.current.pinchStartDist)
                )
              );
              cameraRef.current = {
                scale: nextScale,
                offsetX: mx - touchRef.current.pinchWorldX * nextScale,
                offsetY: my - touchRef.current.pinchWorldY * nextScale
              };
              setRenderTick((n) => n + 1);
            }
          }}
          onTouchEnd={(e) => {
            if (e.touches.length === 0) {
              if (touchRef.current.mode === 'pan' && !touchRef.current.moved) {
                const changed = e.changedTouches[0];
                if (changed) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const hit = pickNodeAtScreen(
                    changed.clientX - rect.left,
                    changed.clientY - rect.top,
                    true
                  );
                  setTappedNodeId(hit ? hit.id : null);
                }
              }
              touchRef.current.mode = 'none';
            } else if (e.touches.length === 1 && touchRef.current.mode === 'pinch') {
              const t = e.touches[0];
              touchRef.current.mode = 'pan';
              touchRef.current.moved = true;
              touchRef.current.startX = t.clientX;
              touchRef.current.startY = t.clientY;
              touchRef.current.origOffsetX = cameraRef.current.offsetX;
              touchRef.current.origOffsetY = cameraRef.current.offsetY;
            }
          }}
          onTouchCancel={() => {
            touchRef.current.mode = 'none';
          }}
          onWheel={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const cam = cameraRef.current;
            const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
            const nextScale = Math.max(0.012, Math.min(0.6, cam.scale * factor));
            const wx = (sx - cam.offsetX) / cam.scale;
            const wy = (sy - cam.offsetY) / cam.scale;
            cameraRef.current = {
              scale: nextScale,
              offsetX: sx - wx * nextScale,
              offsetY: sy - wy * nextScale
            };
            setRenderTick((t) => t + 1);
          }}
          onMouseDown={(e) => {
            dragRef.current = {
              dragging: true,
              moved: false,
              startX: e.clientX,
              startY: e.clientY,
              origOffsetX: cameraRef.current.offsetX,
              origOffsetY: cameraRef.current.offsetY
            };
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            setMousePos({ x: sx, y: sy });

            if (dragRef.current.dragging) {
              const dx = e.clientX - dragRef.current.startX;
              const dy = e.clientY - dragRef.current.startY;
              if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                dragRef.current.moved = true;
              }
              cameraRef.current.offsetX = dragRef.current.origOffsetX + dx;
              cameraRef.current.offsetY = dragRef.current.origOffsetY + dy;
              setRenderTick((t) => t + 1);
              return;
            }

            const hit = pickNodeAtScreen(sx, sy);
            setHoveredId(hit?.id ?? null);
          }}
          onMouseUp={(e) => {
            const wasMoved = dragRef.current.moved;
            dragRef.current.dragging = false;
            if (!wasMoved) {
              const rect = e.currentTarget.getBoundingClientRect();
              const hit = pickNodeAtScreen(e.clientX - rect.left, e.clientY - rect.top);
              if (hit) handleNodeClick(hit);
            }
          }}
          onMouseLeave={() => {
            dragRef.current.dragging = false;
            setHoveredId(null);
          }}
        />
      </div>

      {/* 桌面端悬浮节点繁中词条卡 */}
      {tappedNodeId === null && hoveredNode && hoveredDisp && (
        <div
          style={{
            left: Math.min(
              mousePos.x + 16,
              (containerRef.current?.clientWidth ?? 800) - 320
            ),
            top: Math.min(
              mousePos.y + 16,
              (containerRef.current?.clientHeight ?? 600) - 200
            )
          }}
          className="hidden lg:block absolute z-30 w-[300px] bg-[#111310] border border-[#FFB800] p-3 pointer-events-none text-xs space-y-1.5"
        >
          <div className="flex items-start justify-between gap-2 border-b border-[#252922] pb-1.5">
            <div className="min-w-0">
              <div className="font-semibold text-[#FFB800] truncate">
                {formatTerm(hoveredDisp.nameZhTw, termMode) ||
                  hoveredDisp.name ||
                  `#${hoveredNode.id}`}
              </div>
              {hoveredDisp.name &&
                hoveredDisp.nameZhTw &&
                hoveredDisp.nameZhTw !== hoveredDisp.name &&
                !(hoveredNode.classesStart && hoveredNode.classesStart.length > 0) && (
                  <div className="text-[10px] text-[#5A6055] truncate">
                    {hoveredDisp.name}
                  </div>
                )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {allocatedSet.has(hoveredNode.id) && !(hoveredNode.classesStart && hoveredNode.classesStart.length > 0) && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 border ${
                    weaponSetMap.get(hoveredNode.id) === 1
                      ? 'border-[#FF3B30]/60 bg-[#241212] text-[#FF3B30]'
                      : weaponSetMap.get(hoveredNode.id) === 2
                        ? 'border-[#00E676]/60 bg-[#0F1E16] text-[#00E676]'
                        : 'border-[#4A3B14] bg-[#1C180D] text-[#FFB800]'
                  }`}
                >
                  {weaponSetMap.get(hoveredNode.id) === 1
                    ? '一号手'
                    : weaponSetMap.get(hoveredNode.id) === 2
                      ? '二号手'
                      : '共用'}
                </span>
              )}
              <span className="text-[10px] px-1.5 py-0.5 bg-[#171A15] border border-[#252922] text-[#8E9587]">
                {formatTerm(
                  hoveredNode.classesStart && hoveredNode.classesStart.length > 0
                    ? '職業起點'
                    : hoveredNode.isKeystone
                      ? '關鍵天賦'
                      : hoveredNode.isNotable
                        ? '核心天賦'
                        : hoveredNode.isJewelSocket
                          ? '珠寶插槽'
                          : hoveredNode.ascendancyName
                            ? '升華'
                            : hoveredDisp.isClassVariant
                              ? '職業專屬'
                              : '基礎天賦',
                  termMode
                )}
              </span>
            </div>
          </div>

          {heatmapOn &&
            (() => {
              const hp = nodePowerMap.get(hoveredNode.id);
              if (!hp) return null;
              return (
                <div className="px-2 py-1 bg-[#1B170C] border border-[#FFB800]/50 text-[10px] flex items-center justify-between gap-2">
                  <span className="text-[#FFB800] font-semibold">
                    DPS {hp.dpsDeltaPct >= 0 ? '+' : ''}
                    {hp.dpsDeltaPct.toFixed(2)}% · EHP {hp.ehpDeltaPct >= 0 ? '+' : ''}
                    {hp.ehpDeltaPct.toFixed(2)}%
                  </span>
                  <span className="text-[#8E9587]">距路径 {hp.dist} 点</span>
                </div>
              );
            })()}

          {hoveredNode.isJewelSocket &&
            allocatedSet.has(hoveredNode.id) &&
            (() => {
              const sj = jewelByNodeId.get(hoveredNode.id);
              if (sj && sj.itemId > 0) {
                const isUnique = (sj.rarity || '').toUpperCase() === 'UNIQUE';
                const jewelTitle = isUnique
                  ? formatTerm(sj.nameZhTw, termMode) || sj.name
                  : formatTerm(sj.baseNameZhTw, termMode) || sj.baseName || sj.name;
                return (
                  <div className="bg-[#0B0C0A] border border-[#00E5FF]/50 p-2 space-y-1">
                    <div className="text-[11px] font-semibold text-[#00E5FF]">
                      已镶嵌：{jewelTitle}
                      {!isUnique && sj.name ? (
                        <span className="ml-1.5 text-[10px] font-normal text-[#8E9587]">
                          ({sj.name})
                        </span>
                      ) : null}
                    </div>
                    {sj.mods.map((m, i) => (
                      <div key={i} className="text-[11px] text-[#E6E8E3]">
                        · {m.translated ? formatTerm(m.zhTw, termMode) : m.en}
                      </div>
                    ))}
                  </div>
                );
              }
              return (
                <div className="text-[#00E5FF] text-[11px]">
                  空珠宝插槽（未镶嵌珠宝）
                </div>
              );
            })()}

          {hoveredNode.classesStart && hoveredNode.classesStart.length > 0 ? (
            <div className="space-y-1.5 text-[11px]">
              {hoveredNode.startAttributeLabelZhTw && (
                <div className="text-[#8E9587]">
                  所属属性区：
                  <span className="text-[#E6E8E3]">
                    {formatTerm(hoveredNode.startAttributeLabelZhTw, termMode)}
                  </span>
                </div>
              )}
              <div className="space-y-1">
                <div className="text-[#8E9587]">对应开放职业：</div>
                <div className="flex flex-wrap gap-1.5">
                  {hoveredNode.classesStart.map((clsEn, idx) => {
                    const clsZh = formatTerm(
                      hoveredNode.classesStartZhTw?.[idx] ?? clsEn,
                      termMode
                    );
                    const isCurrent = buildState?.className === clsEn;
                    return (
                      <span
                        key={clsEn}
                        className={`px-1.5 py-0.5 border text-[10px] ${
                          isCurrent
                            ? 'bg-[#221E12] border-[#FFB800] text-[#FFB800] font-semibold'
                            : 'bg-[#171A15] border-[#252922] text-[#E6E8E3]'
                        }`}
                      >
                        {clsZh} ({clsEn})
                        {isCurrent ? ' · 当前' : ''}
                      </span>
                    );
                  })}
                </div>
              </div>
              {hoveredNode.classesStart.length > 1 && (
                <div className="text-[10px] text-[#00E676] leading-relaxed">
                  共享出发点：两职业共用此起点，切换职业后周围专属起始分支会自动切换。
                </div>
              )}
            </div>
          ) : hoveredDisp.stats.length > 0 ? (
            <div className="space-y-1">
              {hoveredDisp.stats.map((st, idx) => (
                <div key={idx} className="leading-relaxed">
                  <span className={st.translated ? 'text-[#E6E8E3]' : 'text-[#8E9587]'}>
                    {st.translated ? formatTerm(st.zhTw, termMode) : st.zhTw}
                  </span>
                  {!st.translated && (
                    <span className="ml-1.5 text-[10px] px-1 bg-[#171A15] text-[#5A6055]">
                      {formatTerm('未譯', termMode)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[#5A6055]">无属性描述（起点或占位节点）</div>
          )}

          <div className="pt-1 border-t border-[#252922] text-[10px] flex items-center justify-between">
            {allocatedSet.has(hoveredNode.id) ? (
              hoveredNode.isJewelSocket ? (
                <span className="text-[#00E5FF]">点击选择 / 更换 / 卸下珠宝</span>
              ) : (
                <span className="text-[#FF3B30]">点击取消此节点（自动剪除孤立分支）</span>
              )
            ) : hoverPath.length > 0 ? (
              hoverValidation.ok ? (
                <span className="text-[#00E676]">
                  点击沿最短路径分配（消耗 {hoverPath.length} 点）
                </span>
              ) : (
                <span className="text-[#FF3B30]">
                  超出上限：{hoverValidation.reason}
                </span>
              )
            ) : (
              <span className="text-[#5A6055]">当前不可从已点区域连通</span>
            )}
            <span className="text-[#5A6055]">#{hoveredNode.id}</span>
          </div>
        </div>
      )}

      {/* Top-8 推荐节点浮动卡 */}
      {heatmapOn && topHeatNodes.length > 0 && (
        <div className="absolute bottom-11 left-3 z-20 w-[260px] bg-[#111310]/95 border border-[#252922] p-2 space-y-1 text-[11px]">
          <div className="flex items-center justify-between text-[10px] text-[#FFB800] font-semibold pb-1 border-b border-[#252922]">
            <span>
              推荐加点 Top {topHeatNodes.length}（{heatmapMetric.toUpperCase()}）
            </span>
            <span className="text-[#8E9587] font-normal">点击定位</span>
          </div>
          <div className="max-h-44 overflow-y-auto divide-y divide-[#1A1D17]">
            {topHeatNodes.map((hn) => {
              const tn = nodeById.get(hn.id);
              const td = tn
                ? resolveNodeDisplay(tn, buildState?.className, buildState?.ascendClassName)
                : null;
              const score = nodePowerScore(hn);
              return (
                <button
                  key={hn.id}
                  type="button"
                  onClick={() => {
                    if (tn) {
                      centerOnWorld(tn.x, tn.y, Math.max(cameraRef.current.scale, 0.14));
                      setHoveredId(tn.id);
                    }
                  }}
                  className="w-full py-1 px-1 flex items-center justify-between gap-2 text-left hover:bg-[#171A15] cursor-pointer"
                >
                  <span className="truncate text-[#E6E8E3]">
                    {td ? formatTerm(td.nameZhTw, termMode) || td.name : `#${hn.id}`}
                    <span className="ml-1 text-[9px] text-[#5A6055]">({hn.dist}步)</span>
                  </span>
                  <span
                    className={`shrink-0 font-semibold ${
                      heatmapMetric === 'ehp' ? 'text-[#00E676]' : 'text-[#FFB800]'
                    }`}
                  >
                    +{score.toFixed(2)}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 手机端轻触节点底部详情与操作抽屉 */}
      {tappedNode && tappedDisp && (
        <div className="lg:hidden absolute bottom-2 left-2 right-2 z-30 bg-[#111310]/98 border border-[#FFB800] p-3 text-xs space-y-2 shadow-2xl max-h-[48%] overflow-y-auto">
          <div className="flex items-start justify-between gap-2 border-b border-[#252922] pb-1.5">
            <div className="min-w-0">
              <div className="font-semibold text-[#FFB800] truncate">
                {formatTerm(tappedDisp.nameZhTw, termMode) ||
                  tappedDisp.name ||
                  `#${tappedNode.id}`}
              </div>
              {tappedDisp.name &&
                tappedDisp.nameZhTw &&
                tappedDisp.nameZhTw !== tappedDisp.name &&
                !(tappedNode.classesStart && tappedNode.classesStart.length > 0) && (
                  <div className="text-[10px] text-[#5A6055] truncate">
                    {tappedDisp.name}
                  </div>
                )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {allocatedSet.has(tappedNode.id) &&
                !(tappedNode.classesStart && tappedNode.classesStart.length > 0) && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 border ${
                      weaponSetMap.get(tappedNode.id) === 1
                        ? 'border-[#FF3B30]/60 bg-[#241212] text-[#FF3B30]'
                        : weaponSetMap.get(tappedNode.id) === 2
                          ? 'border-[#00E676]/60 bg-[#0F1E16] text-[#00E676]'
                          : 'border-[#4A3B14] bg-[#1C180D] text-[#FFB800]'
                    }`}
                  >
                    {weaponSetMap.get(tappedNode.id) === 1
                      ? '一号手'
                      : weaponSetMap.get(tappedNode.id) === 2
                        ? '二号手'
                        : '共用'}
                  </span>
                )}
              <button
                type="button"
                onClick={() => setTappedNodeId(null)}
                aria-label="关闭节点详情"
                className="p-0.5 text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {tappedDisp.stats.length > 0 ? (
            <div className="space-y-1">
              {tappedDisp.stats.map((st, idx) => (
                <div key={idx} className="text-[11px] leading-relaxed text-[#E6E8E3]">
                  {st.translated ? formatTerm(st.zhTw, termMode) : st.zhTw}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-[#5A6055]">
              {tappedNode.classesStart?.length ? '职业起点节点' : '无属性描述（起点或占位节点）'}
            </div>
          )}

          {!(tappedNode.classesStart && tappedNode.classesStart.length > 0) && (
            <div className="pt-1 border-t border-[#252922]">
              {allocatedSet.has(tappedNode.id) ? (
                tappedNode.isJewelSocket ? (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenJewelSocket(tappedNode.id);
                      setTappedNodeId(null);
                    }}
                    className="w-full py-2 text-xs font-semibold bg-[#0E1E22] border border-[#00E5FF] text-[#00E5FF] cursor-pointer"
                  >
                    选择 / 更换 / 卸下珠宝
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      handleNodeClick(tappedNode);
                      setTappedNodeId(null);
                    }}
                    className="w-full py-2 text-xs font-semibold bg-[#241212] border border-[#FF3B30] text-[#FF3B30] cursor-pointer disabled:opacity-50"
                  >
                    取消此节点（自动剪除孤立分支）
                  </button>
                )
              ) : hoverPath.length > 0 ? (
                hoverValidation.ok ? (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      handleNodeClick(tappedNode);
                      setTappedNodeId(null);
                    }}
                    className={`w-full py-2 text-xs font-semibold border cursor-pointer disabled:opacity-50 ${
                      brush === 1
                        ? 'bg-[#241212] border-[#FF3B30] text-[#FF3B30]'
                        : brush === 2
                          ? 'bg-[#0F1E16] border-[#00E676] text-[#00E676]'
                          : 'bg-[#221D10] border-[#FFB800] text-[#FFB800]'
                    }`}
                  >
                    {brush === 1
                      ? `用一号手分配（消耗 ${hoverPath.length} 点）`
                      : brush === 2
                        ? `用二号手分配（消耗 ${hoverPath.length} 点）`
                        : `分配此节点（消耗 ${hoverPath.length} 点）`}
                  </button>
                ) : (
                  <div className="w-full py-1.5 px-2 text-[11px] bg-[#241212] border border-[#FF3B30]/60 text-[#FF6B63]">
                    超出上限：{hoverValidation.reason}
                  </div>
                )
              ) : (
                <div className="text-[11px] text-[#5A6055] text-center py-1">
                  当前不可从已点区域连通
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 手机端单手 +/- 缩放按钮（未展开底部节点卡时显示） */}
      {!tappedNode && (
        <div className="lg:hidden absolute bottom-3 right-2.5 z-20 flex flex-col border border-[#252922] bg-[#111310]/95">
          <button
            type="button"
            onClick={() => zoomAtCanvasCenter(1.25)}
            aria-label="放大天赋树"
            className="p-2 text-[#E6E8E3] hover:text-[#FFB800] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => zoomAtCanvasCenter(1 / 1.25)}
            aria-label="缩小天赋树"
            className="p-2 border-t border-[#252922] text-[#E6E8E3] hover:text-[#FFB800] cursor-pointer"
          >
            <Minus className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 左下角操作提示 */}
      <div className="hidden lg:block absolute bottom-3 left-3 bg-[#111310]/95 border border-[#252922] px-2.5 py-1 text-[11px] text-[#8E9587] pointer-events-none">
        左键拖拽平移 · 滚轮缩放 · 点击节点自动最短路径连点 / 取消剪枝
      </div>
      {!tappedNode && (
        <div className="lg:hidden absolute bottom-3 left-2.5 bg-[#111310]/90 border border-[#252922] px-2 py-1 text-[10px] text-[#8E9587] pointer-events-none">
          单指拖动 · 双指缩放 · 点按查看与加点
        </div>
      )}
    </main>
  );
}
