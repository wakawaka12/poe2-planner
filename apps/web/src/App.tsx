import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  GitBranch,
  Share2,
  Shield,
  Sparkles,
  X
} from 'lucide-react';
import type {
  BuildHistorySource,
  BuildHistorySummary,
  BuildMutations,
  CalcResult,
  GemMetaItem,
  ItemBaseMeta,
  RuneMetaItem,
  ShareBuildMeta,
  TreeMetaResponse,
  TreeNodeView,
  UniqueItemTemplate,
  UniqueJewelTemplate
} from '@poe2-planner/shared';
import {
  createShareLinkApi,
  deleteBuildHistoryApi,
  exportBuildApi,
  fetchBlankBuild,
  fetchBuildHistoryApi,
  fetchGemsMeta,
  fetchItemBasesMeta,
  fetchJewelsMeta,
  fetchRunesMeta,
  fetchSampleBuild,
  fetchSharedBuildApi,
  fetchTreeMeta,
  fetchUniquesMeta,
  importBuild,
  loadBuildHistoryApi,
  mutateBuild,
  saveBuildHistoryApi,
  updateBuildHistoryApi
} from './api';
import { LeftPanel } from './components/LeftPanel';
import { PassiveTreeCanvas } from './components/PassiveTreeCanvas';
import { StatsPanel } from './components/StatsPanel';
import { TopBar } from './components/TopBar';
import {
  computeClipboardFingerprint,
  detectClipboardPayload,
  formatCalcDiffSummary,
  isBuildPayloadKind,
  type DetectedClipboardPayload
} from './utils/clipboardDetect';
import type { TermScriptMode } from './utils/search';
import { pruneDisconnectedNodes } from './utils/treeGraph';

const BuildHistoryDrawer = lazy(() =>
  import('./components/BuildHistoryDrawer').then((m) => ({ default: m.BuildHistoryDrawer }))
);
const EquipmentWorkbench = lazy(() =>
  import('./components/EquipmentWorkbench').then((m) => ({ default: m.EquipmentWorkbench }))
);
const ImportSyncModal = lazy(() =>
  import('./components/ImportSyncModal').then((m) => ({ default: m.ImportSyncModal }))
);
const JewelSocketModal = lazy(() =>
  import('./components/JewelSocketModal').then((m) => ({ default: m.JewelSocketModal }))
);
const QuickPasteCompareModal = lazy(() =>
  import('./components/QuickPasteCompareModal').then((m) => ({
    default: m.QuickPasteCompareModal
  }))
);

const BUILD_XML_STORAGE_KEY = 'poe2_current_build_xml';
const BUILD_CALC_STORAGE_KEY = 'poe2_current_build_calc_v2';

function readCachedBuildSnapshot(): { xml: string; calc: CalcResult | null } {
  try {
    const savedXml = localStorage.getItem(BUILD_XML_STORAGE_KEY) ?? '';
    const rawCalc = localStorage.getItem(BUILD_CALC_STORAGE_KEY);
    if (savedXml && rawCalc) {
      const parsed = JSON.parse(rawCalc) as CalcResult;
      if (parsed && parsed.ok && parsed.state && parsed.state.tree?.passivePoints) {
        return { xml: savedXml, calc: { ...parsed, xml: savedXml } };
      }
    }
    return { xml: savedXml, calc: null };
  } catch {
    return { xml: '', calc: null };
  }
}

function persistBuildSnapshot(next: CalcResult) {
  if (!next.ok) return;
  try {
    if (next.xml) {
      localStorage.setItem(BUILD_XML_STORAGE_KEY, next.xml);
    }
    // 剔除大体积 xml 字段减少 localStorage 空间占用
    const { xml: _omitXml, ...slimCalc } = next;
    localStorage.setItem(BUILD_CALC_STORAGE_KEY, JSON.stringify(slimCalc));
  } catch {
    // 忽略配额限制异常
  }
}

export function App() {
  const [treeMeta, setTreeMeta] = useState<TreeMetaResponse | null>(null);
  const [gemsMeta, setGemsMeta] = useState<GemMetaItem[]>([]);
  const [jewelsMeta, setJewelsMeta] = useState<UniqueJewelTemplate[]>([]);
  const [uniquesMeta, setUniquesMeta] = useState<UniqueItemTemplate[]>([]);
  const [runesMeta, setRunesMeta] = useState<RuneMetaItem[]>([]);
  const [itemBasesMeta, setItemBasesMeta] = useState<ItemBaseMeta[]>([]);
  const [mainView, setMainView] = useState<'tree' | 'equipment'>('tree');
  const [mobileTab, setMobileTab] = useState<'tree' | 'skills' | 'equipment' | 'stats'>('tree');
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const [activeJewelNodeId, setActiveJewelNodeId] = useState<number | null>(null);
  const [inspectedSkill, setInspectedSkill] = useState<{
    groupIndex: number;
    activeIndex: number;
  } | null>(null);
  const initialSnapshotRef = useRef<{ xml: string; calc: CalcResult | null } | null>(null);
  if (initialSnapshotRef.current === null) {
    initialSnapshotRef.current = readCachedBuildSnapshot();
  }
  const [xml, setXml] = useState<string>(initialSnapshotRef.current.xml);
  const [calc, setCalc] = useState<CalcResult | null>(initialSnapshotRef.current.calc);
  const [prevCalc, setPrevCalc] = useState<CalcResult | null>(null);
  const [loading, setLoading] = useState<boolean>(!initialSnapshotRef.current.calc);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [termMode, setTermMode] = useState<TermScriptMode>(() => {
    try {
      const saved = localStorage.getItem('poe2_term_mode');
      if (saved === 'zh-TW' || saved === 'zh-CN') return saved;
    } catch {
      // ignore
    }
    return 'zh-CN';
  });

  const handleChangeTermMode = (mode: TermScriptMode) => {
    setTermMode(mode);
    try {
      localStorage.setItem('poe2_term_mode', mode);
    } catch {
      // ignore
    }
  };

  // 导入弹窗、剪贴板自动同步、全局试穿对比、短链分享预览与历史构筑抽屉
  const [importOpen, setImportOpen] = useState(false);
  const [awaitingExternalSync, setAwaitingExternalSync] = useState(false);
  const [clipboardBanner, setClipboardBanner] = useState<
    | { mode: 'detected'; payload: DetectedClipboardPayload }
    | { mode: 'awaiting_click' }
    | null
  >(null);
  const [quickPasteItemRaw, setQuickPasteItemRaw] = useState<string | null>(null);
  const ownClipboardFpsRef = useRef<Set<string>>(new Set());
  const dismissedClipboardFpsRef = useRef<Set<string>>(new Set());
  const clipboardCheckBusyRef = useRef(false);
  const [sharedPreview, setSharedPreview] = useState<ShareBuildMeta | null>(null);
  const [sharing, setSharing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<BuildHistorySummary[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('poe2_panel_left_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('poe2_panel_right_collapsed') === '1';
    } catch {
      return false;
    }
  });

  const setLeftCollapsedPersist = (val: boolean | ((prev: boolean) => boolean)) => {
    setLeftCollapsed((prev) => {
      const next = typeof val === 'function' ? val(prev) : val;
      try {
        localStorage.setItem('poe2_panel_left_collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const setRightCollapsedPersist = (val: boolean | ((prev: boolean) => boolean)) => {
    setRightCollapsed((prev) => {
      const next = typeof val === 'function' ? val(prev) : val;
      try {
        localStorage.setItem('poe2_panel_right_collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleToggleFocusMode = () => {
    const bothCollapsed = leftCollapsed && rightCollapsed;
    setLeftCollapsedPersist(!bothCollapsed);
    setRightCollapsedPersist(!bothCollapsed);
  };

  // 分享码弹窗（确保无剪贴板权限也能直接复制）
  const [shareCodeModal, setShareCodeModal] = useState<string | null>(null);

  const showNotice = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  };

  const applyCalcResult = (next: CalcResult, keepPrev = true, persist = true) => {
    if (!next.ok) {
      showNotice('err', next.error || 'PoB2 计算返回错误');
      return;
    }
    if (keepPrev && calc) {
      setPrevCalc(calc);
    } else if (!keepPrev) {
      setPrevCalc(null);
    }
    if (!keepPrev) {
      setInspectedSkill(null);
    } else if (inspectedSkill) {
      const exists = next.state?.skills.some(
        (g) =>
          g.index === inspectedSkill.groupIndex &&
          (g.activeSkills?.some((a) => a.activeIndex === inspectedSkill.activeIndex) ?? false)
      );
      if (!exists) setInspectedSkill(null);
    }
    setCalc(next);
    if (next.xml) {
      setXml(next.xml);
    }
    if (persist) {
      persistBuildSnapshot(next);
    }
  };

  useEffect(() => {
    let active = true;
    const snap = initialSnapshotRef.current ?? { xml: '', calc: null };

    // 非首屏重元数据后台异步加载，不阻塞主画布渲染与计算结果呈现
    void Promise.all([
      fetchJewelsMeta().catch(() => null),
      fetchUniquesMeta().catch(() => null),
      fetchRunesMeta().catch(() => null),
      fetchItemBasesMeta().catch(() => null)
    ]).then(([jewelsRes, uniquesRes, runesRes, itemBasesRes]) => {
      if (!active) return;
      if (jewelsRes) setJewelsMeta(jewelsRes.jewels);
      if (uniquesRes) setUniquesMeta(uniquesRes.uniques);
      if (runesRes) setRunesMeta(runesRes.runes);
      if (itemBasesRes?.bases) setItemBasesMeta(itemBasesRes.bases);
    });

    (async () => {
      try {
        const shareMatch = window.location.pathname.match(/^\/s\/([A-Za-z0-9]{6,12})\/?$/);
        const shareCode = shareMatch?.[1] || null;
        const needsBuildFetch = !shareCode && (!snap.xml || !snap.calc);
        const [tree, gems, histList, sharedRes, fetchedBuild] = await Promise.all([
          fetchTreeMeta(),
          fetchGemsMeta(),
          fetchBuildHistoryApi().catch(() => [] as BuildHistorySummary[]),
          shareCode ? fetchSharedBuildApi(shareCode).catch((e) => ({ ok: false as const, error: (e as Error).message })) : Promise.resolve(null),
          needsBuildFetch
            ? snap.xml
              ? importBuild(snap.xml).catch(() => null)
              : fetchSampleBuild()
            : Promise.resolve(null)
        ]);
        if (!active) return;
        setTreeMeta(tree);
        setGemsMeta(gems.gems);
        setHistoryItems(histList);

        if (shareCode) {
          if (sharedRes && 'calc' in sharedRes && sharedRes.ok && sharedRes.calc.ok) {
            setSharedPreview(sharedRes.meta);
            applyCalcResult(sharedRes.calc, false, false);
          } else {
            window.history.replaceState({}, '', '/');
            showNotice('err', (sharedRes && 'error' in sharedRes ? sharedRes.error : null) || '分享短链不存在或已失效');
            const fallback = snap.xml
              ? await importBuild(snap.xml).catch(() => fetchSampleBuild())
              : await fetchSampleBuild();
            if (active && fallback.ok) {
              applyCalcResult(fallback, false, true);
            }
          }
          return;
        }

        if (fetchedBuild) {
          if (fetchedBuild.ok) {
            setCalc(fetchedBuild);
            if (fetchedBuild.xml) setXml(fetchedBuild.xml);
            persistBuildSnapshot(fetchedBuild);
            if (!snap.xml && histList.length === 0 && fetchedBuild.xml) {
              saveBuildHistoryApi({
                title: '示范构筑 · 血法師 電球',
                sourceFormat: 'sample',
                xml: fetchedBuild.xml,
                calc: fetchedBuild
              })
                .then((saved) => {
                  if (!active) return;
                  setActiveHistoryId(saved.id);
                  setHistoryItems([saved]);
                })
                .catch(() => undefined);
            }
          } else if (snap.xml) {
            // 若本地 XML 恢复失败，降级拉一次示范构筑
            const fallback = await fetchSampleBuild();
            if (active && fallback.ok) {
              setCalc(fallback);
              if (fallback.xml) setXml(fallback.xml);
              persistBuildSnapshot(fallback);
            }
          } else {
            showNotice('err', fetchedBuild.error || '示范构筑初始化失败');
          }
        }
      } catch (err) {
        if (active) showNotice('err', (err as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // 键盘快捷键：[ 切换左侧栏，] 切换右侧栏，\ 专注大画布
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '[') {
        e.preventDefault();
        setLeftCollapsedPersist((v) => !v);
      } else if (e.key === ']') {
        e.preventDefault();
        setRightCollapsedPersist((v) => !v);
      } else if (e.key === '\\') {
        e.preventDefault();
        handleToggleFocusMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const recordHistoryEntry = async (
    result: CalcResult,
    sourceFormat: BuildHistorySource,
    title: string,
    id?: string
  ) => {
    if (!result.ok || !result.xml) return;
    try {
      const saved = await saveBuildHistoryApi({
        id,
        title,
        sourceFormat,
        xml: result.xml,
        calc: result
      });
      setActiveHistoryId(saved.id);
      const list = await fetchBuildHistoryApi();
      setHistoryItems(list);
    } catch {
      // 历史持久化失败不影响主流程计算
    }
  };

  const defaultShareTitle = calc?.state
    ? `${calc.state.classNameZhTw || calc.state.className}${
        calc.state.ascendClassName && calc.state.ascendClassName !== 'None'
          ? ` · ${calc.state.ascendClassNameZhTw || calc.state.ascendClassName}`
          : ''
      }${
        calc.buildInfo.mainSkillNameZhTw || calc.buildInfo.mainSkillName
          ? ` · ${calc.buildInfo.mainSkillNameZhTw || calc.buildInfo.mainSkillName}`
          : ''
      }`
    : 'PoE2 构筑分享';

  const handleShareBuild = async () => {
    if (!xml || !calc?.ok) return;
    setSharing(true);
    try {
      const res = await createShareLinkApi({
        xml,
        title: defaultShareTitle,
        calc
      });
      const fullUrl = `${window.location.origin}${res.path}`;
      ownClipboardFpsRef.current.add(computeClipboardFingerprint(fullUrl));
      try {
        await navigator.clipboard.writeText(fullUrl);
        showNotice('ok', `已生成并复制短链：${fullUrl}`);
      } catch {
        setShareCodeModal(fullUrl);
        showNotice('ok', `短链已生成：${fullUrl}`);
      }
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setSharing(false);
    }
  };

  const handleCloneSharedBuild = async () => {
    if (!xml || !calc?.ok || !sharedPreview) return;
    setLoading(true);
    try {
      const saved = await saveBuildHistoryApi({
        title: sharedPreview.title,
        sourceFormat: 'share',
        xml,
        calc
      });
      persistBuildSnapshot(calc);
      setActiveHistoryId(saved.id);
      const list = await fetchBuildHistoryApi();
      setHistoryItems(list);
      setSharedPreview(null);
      window.history.replaceState({}, '', '/');
      showNotice('ok', `已将分享构筑「${saved.title}」克隆到我的历史空间`);
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleExitSharedPreview = async () => {
    setSharedPreview(null);
    window.history.replaceState({}, '', '/');
    setLoading(true);
    try {
      const snap = readCachedBuildSnapshot();
      const next = snap.xml
        ? await importBuild(snap.xml).catch(() => fetchSampleBuild())
        : await fetchSampleBuild();
      if (next.ok) {
        applyCalcResult(next, false, true);
      }
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleMutate = async (mutations: BuildMutations) => {
    if (!xml) return;
    setLoading(true);
    try {
      const next = await mutateBuild(xml, mutations);
      applyCalcResult(next, true, !sharedPreview);
      if (next.ok && !sharedPreview && activeHistoryId && (next.xml || xml)) {
        void saveBuildHistoryApi({
          id: activeHistoryId,
          xml: next.xml || xml,
          calc: next
        })
          .then(() => fetchBuildHistoryApi())
          .then((list) => setHistoryItems(list))
          .catch(() => undefined);
      }
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleLoadSample = async () => {
    setLoading(true);
    try {
      const next = await fetchSampleBuild();
      applyCalcResult(next, false);
      showNotice('ok', '已加载示范构筑：血法師 電球 (Blood Mage Spark)');
      void recordHistoryEntry(next, 'sample', '示范构筑 · 血法師 電球');
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleLoadBlank = async () => {
    setLoading(true);
    try {
      const next = await fetchBlankBuild();
      applyCalcResult(next, false);
      showNotice('ok', '已新建空白构筑');
      void recordHistoryEntry(next, 'blank', '新建空白构筑');
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleImportBuildText = async (
    rawInput: string,
    opts?: { keepPrev?: boolean; sourceLabel?: string; fileName?: string }
  ): Promise<boolean> => {
    const trimmed = rawInput.trim();
    if (!trimmed) return false;
    const prevSnapshot = calc;
    const shouldKeepPrev = Boolean(opts?.keepPrev && prevSnapshot?.ok);
    setLoading(true);
    try {
      const next = await importBuild(trimmed);
      if (!next.ok) {
        showNotice('err', next.error || '构筑导入失败');
        return false;
      }
      if (sharedPreview) {
        setSharedPreview(null);
        window.history.replaceState({}, '', '/');
      }
      applyCalcResult(next, shouldKeepPrev, true);
      dismissedClipboardFpsRef.current.add(computeClipboardFingerprint(trimmed));
      setClipboardBanner((cur) =>
        cur?.mode === 'detected' &&
        cur.payload.fingerprint === computeClipboardFingerprint(trimmed)
          ? null
          : cur
      );
      setAwaitingExternalSync(false);

      const diffText = shouldKeepPrev ? formatCalcDiffSummary(prevSnapshot, next) : '';
      const diffSuffix = diffText ? `（变化：${diffText}）` : '';

      if (next.importMeta?.sourceFormat === 'build') {
        const nodeCount = next.state?.tree.nodes.length ?? 0;
        const skillCount = next.state?.skills.length ?? 0;
        const itemCount = next.state?.items.filter((i) => i.id > 0).length ?? 0;
        const firstWarn = next.importMeta.warnings?.[0];
        const warnCount = next.importMeta.warnings?.length ?? 0;
        const warnText = firstWarn
          ? `（${firstWarn}${warnCount > 1 ? ` 等 ${warnCount} 项` : ''}）`
          : '';
        if (nodeCount === 0) {
          showNotice(
            'err',
            `已载入 .build「${next.importMeta.buildName || opts?.fileName || '未命名'}」，但未识别到有效天赋节点${warnText}`
          );
        } else {
          showNotice(
            'ok',
            `已反向导入 .build 构筑「${next.importMeta.buildName || opts?.fileName || '未命名'}」（天赋 ${nodeCount} 点 · 技能 ${skillCount} 组 · 装备 ${itemCount} 件）${warnText}${diffSuffix}`
          );
        }
      } else {
        const prefix = opts?.sourceLabel || '构筑导入成功';
        showNotice('ok', `${prefix}${diffSuffix}`);
      }
      const histTitle =
        next.importMeta?.buildName ||
        `${next.state?.classNameZhTw || next.buildInfo.className} · ${next.buildInfo.mainSkillNameZhTw || next.buildInfo.mainSkillName || '导入构筑'}`;
      void recordHistoryEntry(next, next.importMeta?.sourceFormat ?? 'xml', histTitle);
      return true;
    } catch (err) {
      showNotice('err', (err as Error).message);
      return false;
    } finally {
      setLoading(false);
    }
  };

  // 切回页面时静默检测剪贴板中的 PoB2 分享码 / 链接 / 游戏内装备
  useEffect(() => {
    const checkClipboardOnReturn = async () => {
      if (clipboardCheckBusyRef.current) return;
      if (document.visibilityState === 'hidden') return;
      if (importOpen || quickPasteItemRaw !== null || activeJewelNodeId !== null) return;
      if (!window.isSecureContext || !navigator.clipboard?.readText) {
        if (awaitingExternalSync) {
          setClipboardBanner({ mode: 'awaiting_click' });
        }
        return;
      }

      clipboardCheckBusyRef.current = true;
      try {
        const text = await navigator.clipboard.readText();
        const detected = detectClipboardPayload(text);
        if (
          detected.kind === 'none' ||
          ownClipboardFpsRef.current.has(detected.fingerprint) ||
          dismissedClipboardFpsRef.current.has(detected.fingerprint)
        ) {
          if (awaitingExternalSync) {
            setClipboardBanner((cur) => cur ?? { mode: 'awaiting_click' });
          }
          return;
        }
        if (detected.kind === 'game_item' && !(xml && calc?.ok)) {
          return;
        }
        setClipboardBanner({ mode: 'detected', payload: detected });
        setAwaitingExternalSync(false);
      } catch {
        // 浏览器策略不允许无手势读取剪贴板时，若用户刚打开过 pob.cool 则给出 1 键读取提示条
        if (awaitingExternalSync) {
          setClipboardBanner({ mode: 'awaiting_click' });
        }
      } finally {
        clipboardCheckBusyRef.current = false;
      }
    };

    const onFocus = () => {
      void checkClipboardOnReturn();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkClipboardOnReturn();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [awaitingExternalSync, importOpen, quickPasteItemRaw, activeJewelNodeId, xml, calc?.ok]);

  // 全局 Ctrl+V：在非输入框/非弹窗状态下粘贴游戏装备即刻试穿对比，粘贴 PoB 码即刻同步构筑
  useEffect(() => {
    const onGlobalPaste = (e: ClipboardEvent) => {
      if (
        importOpen ||
        quickPasteItemRaw !== null ||
        activeJewelNodeId !== null ||
        shareCodeModal !== null
      ) {
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      const target = e.target as HTMLElement | null;
      const isEditable = (el: HTMLElement | null) =>
        Boolean(
          el &&
            (el.tagName === 'INPUT' ||
              el.tagName === 'TEXTAREA' ||
              el.tagName === 'SELECT' ||
              el.isContentEditable)
        );
      if (isEditable(active) || isEditable(target)) {
        return;
      }
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text.trim()) return;
      const detected = detectClipboardPayload(text);
      if (detected.kind === 'none') return;

      if (detected.kind === 'game_item') {
        e.preventDefault();
        if (xml && calc?.ok) {
          setClipboardBanner((cur) =>
            cur?.mode === 'detected' && cur.payload.fingerprint === detected.fingerprint
              ? null
              : cur
          );
          setQuickPasteItemRaw(detected.rawText);
        } else {
          showNotice('err', '请先加载或同步构筑后再试穿对比装备');
        }
        return;
      }

      if (isBuildPayloadKind(detected.kind)) {
        e.preventDefault();
        setClipboardBanner(null);
        void handleImportBuildText(detected.rawText, {
          keepPrev: Boolean(calc?.ok),
          sourceLabel: '已从剪贴板同步构筑'
        });
      }
    };
    window.addEventListener('paste', onGlobalPaste);
    return () => window.removeEventListener('paste', onGlobalPaste);
  });

  const handleBannerManualReadClipboard = async () => {
    if (!navigator.clipboard?.readText) {
      setImportOpen(true);
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      const detected = detectClipboardPayload(text);
      if (detected.kind === 'game_item') {
        setClipboardBanner(null);
        setAwaitingExternalSync(false);
        if (xml && calc?.ok) {
          setQuickPasteItemRaw(detected.rawText);
        } else {
          showNotice('err', '请先加载或同步构筑后再试穿对比装备');
        }
        return;
      }
      if (isBuildPayloadKind(detected.kind)) {
        setClipboardBanner(null);
        setAwaitingExternalSync(false);
        await handleImportBuildText(detected.rawText, {
          keepPrev: Boolean(calc?.ok),
          sourceLabel: '已从剪贴板同步构筑'
        });
        return;
      }
      showNotice('err', '剪贴板里未检测到 PoB2 分享码或游戏内装备文本');
    } catch {
      showNotice('err', '无法读取剪贴板，请直接按 Ctrl+V 粘贴');
    }
  };

  const handleExport = async (format: 'build' | 'xml' | 'pob_code') => {
    if (!xml) return;
    setLoading(true);
    try {
      const name = calc?.state
        ? `${calc.state.className} - ${calc.state.ascendClassName || 'Base'}`
        : 'poe2-build';
      const res = await exportBuildApi(xml, format, name);

      if (format === 'pob_code') {
        ownClipboardFpsRef.current.add(computeClipboardFingerprint(res.content));
        try {
          await navigator.clipboard.writeText(res.content);
          showNotice('ok', `已复制 PoB2 分享码（${res.content.length} 字符）`);
        } catch {
          showNotice('ok', '分享码已生成，请手动复制');
        }
        setShareCodeModal(res.content);
        return;
      }

      const blob = new Blob([res.content], {
        type: format === 'build' ? 'application/json' : 'application/xml'
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      if (format === 'build') {
        const schemaStatus = res.validation?.valid ? 'Schema 校验通过' : '存在 Schema 告警';
        showNotice('ok', `已导出 ${res.filename}（${schemaStatus}）`);
      } else {
        showNotice('ok', `已导出 ${res.filename}`);
      }
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeallocateJewelNode = (nodeId: number) => {
    if (!calc?.state || !treeMeta) return;
    const nodeById = new Map<number, TreeNodeView>();
    for (const n of treeMeta.nodes) nodeById.set(n.id, n);
    const cls = treeMeta.classes.find((c) => c.name === calc.state!.className);
    const rootsSet = new Set<number>();
    if (cls?.startNodeId) rootsSet.add(cls.startNodeId);
    for (const n of treeMeta.nodes) {
      if (
        n.ascendancyName &&
        (n.ascendancyName === calc.state!.ascendClassName ||
          Boolean(n.options?.[calc.state!.ascendClassName])) &&
        n.isAscendancyStart
      ) {
        rootsSet.add(n.id);
      }
    }
    for (const alt of calc.state.tree.alternateStartNodes ?? []) rootsSet.add(alt);
    for (const iso of calc.state.tree.disconnectedAllowedNodes ?? []) {
      if (iso !== nodeId) rootsSet.add(iso);
    }
    const nextSet = new Set(calc.state.tree.nodes);
    nextSet.delete(nodeId);
    const pruned = pruneDisconnectedNodes([...rootsSet], nextSet, nodeById);
    void handleMutate({
      tree: {
        nodes: [...pruned],
        weaponSet1Nodes: calc.state.tree.weaponSet1Nodes.filter((id) => pruned.has(id)),
        weaponSet2Nodes: calc.state.tree.weaponSet2Nodes.filter((id) => pruned.has(id)),
        weaponSet3Nodes: (calc.state.tree.weaponSet3Nodes ?? []).filter((id) => pruned.has(id))
      }
    });
  };

  const equippedCount = calc?.state?.items.filter((i) => i.id > 0).length ?? 0;
  const heroDps =
    calc?.offence?.combinedDps || calc?.offence?.totalDps || 0;
  const heroDpsCompact =
    heroDps >= 1_000_000
      ? `${(heroDps / 1_000_000).toFixed(1)}M`
      : heroDps >= 10_000
        ? `${(heroDps / 1000).toFixed(0)}K`
        : heroDps > 0
          ? `${Math.round(heroDps)}`
          : '';

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#0B0C0A] text-[#E6E8E3] overflow-hidden">
      <TopBar
        buildState={calc?.state ?? null}
        classes={treeMeta?.classes ?? []}
        loading={loading}
        termMode={termMode}
        mainView={mainView}
        equippedCount={equippedCount}
        historyCount={historyItems.length}
        leftCollapsed={leftCollapsed}
        rightCollapsed={rightCollapsed}
        sharing={sharing}
        onChangeMainView={(v) => {
          setMainView(v);
          setMobileTab(v === 'tree' ? 'tree' : 'equipment');
        }}
        onChangeTermMode={handleChangeTermMode}
        onMutate={(m) => void handleMutate(m)}
        onLoadSample={() => void handleLoadSample()}
        onLoadBlank={() => void handleLoadBlank()}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenSync={() => setImportOpen(true)}
        onOpenImport={() => setImportOpen(true)}
        onShareBuild={() => void handleShareBuild()}
        onToggleLeftPanel={() => setLeftCollapsedPersist((v) => !v)}
        onToggleRightPanel={() => setRightCollapsedPersist((v) => !v)}
        onToggleFocusMode={handleToggleFocusMode}
        onExport={(fmt) => void handleExport(fmt)}
      />

      {sharedPreview && (
        <div className="px-3 sm:px-4 py-1.5 text-xs bg-[#111D29] border-b border-[#38BDF8]/50 text-[#BAE6FD] flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Share2 className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
            <span className="truncate">
              正在预览分享构筑：<strong className="text-[#E6E8E3]">{sharedPreview.title}</strong>（/s/
              {sharedPreview.code} · 浏览 {sharedPreview.views} 次）
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleCloneSharedBuild()}
              className="px-2 py-0.5 text-[11px] font-medium bg-[#38BDF8] text-[#0B0C0A] hover:opacity-90 cursor-pointer flex items-center gap-1"
            >
              <BookmarkPlus className="w-3 h-3" />
              克隆到我的空间
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleExitSharedPreview()}
              className="px-2 py-0.5 text-[11px] bg-[#171A15] border border-[#363C31] text-[#E6E8E3] hover:border-[#8E9587] cursor-pointer"
            >
              退出预览
            </button>
          </div>
        </div>
      )}

      {clipboardBanner && (
        <div
          className={`px-3 sm:px-4 py-1.5 text-xs border-b flex items-center justify-between gap-2 flex-wrap shrink-0 ${
            clipboardBanner.mode === 'detected' &&
            clipboardBanner.payload.kind === 'game_item'
              ? 'bg-[#111D29] border-[#38BDF8]/50 text-[#BAE6FD]'
              : 'bg-[#0F1B14] border-[#00E676]/50 text-[#BBF7D0]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <ClipboardPaste className="w-3.5 h-3.5 shrink-0 text-[#00E676]" />
            {clipboardBanner.mode === 'awaiting_click' ? (
              <span className="truncate">
                刚从 <strong className="text-[#E6E8E3]">pob.cool</strong> 回来？点击读取剪贴板里的分享码一键同步
              </span>
            ) : clipboardBanner.payload.kind === 'game_item' ? (
              <span className="truncate">
                检测到剪贴板装备：<strong className="text-[#E6E8E3]">{clipboardBanner.payload.summary}</strong>
              </span>
            ) : (
              <span className="truncate">
                检测到剪贴板构筑：<strong className="text-[#E6E8E3]">{clipboardBanner.payload.summary}</strong>
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {clipboardBanner.mode === 'awaiting_click' ? (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleBannerManualReadClipboard()}
                className="px-2.5 py-0.5 text-[11px] font-semibold bg-[#00E676] text-[#0B0C0A] hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                读取剪贴板并同步
              </button>
            ) : clipboardBanner.payload.kind === 'game_item' ? (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  const raw = clipboardBanner.payload.rawText;
                  dismissedClipboardFpsRef.current.add(clipboardBanner.payload.fingerprint);
                  setClipboardBanner(null);
                  setQuickPasteItemRaw(raw);
                }}
                className="px-2.5 py-0.5 text-[11px] font-semibold bg-[#38BDF8] text-[#0B0C0A] hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                一键试穿对比
              </button>
            ) : (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  const payload = clipboardBanner.payload;
                  setClipboardBanner(null);
                  void handleImportBuildText(payload.rawText, {
                    keepPrev: Boolean(calc?.ok),
                    sourceLabel: '已从剪贴板同步构筑'
                  });
                }}
                className="px-2.5 py-0.5 text-[11px] font-semibold bg-[#00E676] text-[#0B0C0A] hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                一键同步并对比
              </button>
            )}
            <button
              type="button"
              aria-label="忽略提示"
              onClick={() => {
                if (clipboardBanner.mode === 'detected') {
                  dismissedClipboardFpsRef.current.add(clipboardBanner.payload.fingerprint);
                }
                setAwaitingExternalSync(false);
                setClipboardBanner(null);
              }}
              className="p-0.5 hover:opacity-75 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={`px-3 sm:px-4 py-1.5 text-xs border-b flex items-center justify-between gap-2 shrink-0 ${
            notice.kind === 'err'
              ? 'bg-[#241212] border-[#FF3B30] text-[#FF3B30]'
              : 'bg-[#122016] border-[#00E676] text-[#00E676]'
          }`}
        >
          <span className="min-w-0 break-words">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="hover:opacity-75 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {((!isMobile && !leftCollapsed) || (isMobile && mobileTab === 'skills')) && (
          <LeftPanel
            xml={xml}
            calc={calc}
            buildState={calc?.state ?? null}
            gemsMeta={gemsMeta}
            runesMeta={runesMeta}
            loading={loading}
            termMode={termMode}
            inspectedSkill={inspectedSkill}
            onInspectSkill={(sel) => {
              setInspectedSkill(sel);
              if (isMobile && sel) {
                setMobileTab('stats');
              }
            }}
            onMutate={(m) => void handleMutate(m)}
            onOpenJewelSocket={(nid) => setActiveJewelNodeId(nid)}
            onOpenEquipmentWorkbench={() => {
              setMainView('equipment');
              setMobileTab('equipment');
            }}
          />
        )}

        {(!isMobile || mobileTab === 'tree' || mobileTab === 'equipment') && (
          <div className="relative flex-1 min-w-0 flex overflow-hidden">
            {(isMobile ? mobileTab === 'tree' : mainView === 'tree') ? (
              <PassiveTreeCanvas
                xml={xml}
                treeMeta={treeMeta}
                buildState={calc?.state ?? null}
                loading={loading}
                termMode={termMode}
                onMutate={(m) => void handleMutate(m)}
                onOpenJewelSocket={(nid) => setActiveJewelNodeId(nid)}
              />
            ) : (
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center bg-[#0B0C0A] text-xs text-[#8E9587]">
                    正在加载装备人偶台...
                  </div>
                }
              >
                <EquipmentWorkbench
                  xml={xml}
                  calc={calc}
                  buildState={calc?.state ?? null}
                  runesMeta={runesMeta}
                  uniquesMeta={uniquesMeta}
                  itemBasesMeta={itemBasesMeta}
                  loading={loading}
                  termMode={termMode}
                  onMutate={(m) => void handleMutate(m)}
                  onOpenJewelSocket={(nid) => setActiveJewelNodeId(nid)}
                />
              </Suspense>
            )}

            <button
              type="button"
              onClick={() => setLeftCollapsedPersist((v) => !v)}
              title={leftCollapsed ? '展开左侧栏 ([)' : '收起左侧栏 ([)'}
              aria-label={leftCollapsed ? '展开左侧栏' : '收起左侧栏'}
              className="hidden lg:flex absolute left-0 top-1/2 -translate-y-1/2 z-20 w-4 h-16 bg-[#171A15]/95 border border-l-0 border-[#363C31] hover:border-[#FFB800] text-[#8E9587] hover:text-[#FFB800] items-center justify-center cursor-pointer"
            >
              {leftCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <ChevronLeft className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setRightCollapsedPersist((v) => !v)}
              title={rightCollapsed ? '展开右侧栏 (])' : '收起右侧栏 (])'}
              aria-label={rightCollapsed ? '展开右侧栏' : '收起右侧栏'}
              className="hidden lg:flex absolute right-0 top-1/2 -translate-y-1/2 z-20 w-4 h-16 bg-[#171A15]/95 border border-r-0 border-[#363C31] hover:border-[#FFB800] text-[#8E9587] hover:text-[#FFB800] items-center justify-center cursor-pointer"
            >
              {rightCollapsed ? (
                <ChevronLeft className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        )}

        {((!isMobile && !rightCollapsed) || (isMobile && mobileTab === 'stats')) && (
          <StatsPanel
            xml={xml}
            calc={calc}
            prevCalc={prevCalc}
            treeMeta={treeMeta}
            termMode={termMode}
            loading={loading}
            inspectedSkill={inspectedSkill}
            onInspectSkill={setInspectedSkill}
            onMutate={(m) => void handleMutate(m)}
          />
        )}
      </div>

      {/* 手机端底部 4 Tab 主导航栏 */}
      <nav
        aria-label="移动端主视图切换"
        className="lg:hidden shrink-0 bg-[#111310] border-t border-[#252922] safe-bottom"
      >
        <div className="grid grid-cols-4 h-12">
          <button
            type="button"
            onClick={() => {
              setMobileTab('tree');
              setMainView('tree');
            }}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] cursor-pointer ${
              mobileTab === 'tree'
                ? 'text-[#FFB800] border-t-2 border-t-[#FFB800] bg-[#171A15] font-semibold'
                : 'text-[#8E9587]'
            }`}
          >
            <GitBranch className="w-4 h-4" />
            <span>天赋树</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileTab('skills')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] border-l border-[#1E221B] cursor-pointer ${
              mobileTab === 'skills'
                ? 'text-[#FFB800] border-t-2 border-t-[#FFB800] bg-[#171A15] font-semibold'
                : 'text-[#8E9587]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>技能/配置</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileTab('equipment');
              setMainView('equipment');
            }}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] border-l border-[#1E221B] cursor-pointer ${
              mobileTab === 'equipment'
                ? 'text-[#FFB800] border-t-2 border-t-[#FFB800] bg-[#171A15] font-semibold'
                : 'text-[#8E9587]'
            }`}
          >
            <div className="relative flex items-center gap-1">
              <Shield className="w-4 h-4" />
              {equippedCount > 0 && (
                <span className="text-[9px] px-1 bg-[#221E12] text-[#FFB800]">
                  {equippedCount}
                </span>
              )}
            </div>
            <span>装备</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileTab('stats')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] border-l border-[#1E221B] cursor-pointer ${
              mobileTab === 'stats'
                ? 'text-[#FFB800] border-t-2 border-t-[#FFB800] bg-[#171A15] font-semibold'
                : 'text-[#8E9587]'
            }`}
          >
            <div className="flex items-center gap-1">
              <BarChart3 className="w-4 h-4" />
              {heroDpsCompact && (
                <span className="text-[9px] text-[#00E676] font-semibold">
                  {heroDpsCompact}
                </span>
              )}
            </div>
            <span>属性</span>
          </button>
        </div>
      </nav>

      {activeJewelNodeId !== null && (
        <Suspense fallback={null}>
          <JewelSocketModal
            nodeId={activeJewelNodeId}
            currentJewel={
              calc?.state?.jewels?.find((j) => j.nodeId === activeJewelNodeId) ?? null
            }
            jewelTemplates={jewelsMeta}
            termMode={termMode}
            loading={loading}
            onClose={() => setActiveJewelNodeId(null)}
            onSocket={(nid, rawText) =>
              void handleMutate({ socketJewel: { nodeId: nid, rawText } })
            }
            onUnsocket={(nid) => void handleMutate({ unsocketJewel: { nodeId: nid } })}
            onDeallocateNode={handleDeallocateJewelNode}
          />
        </Suspense>
      )}

      {/* 同步 / 导入构筑弹窗 */}
      {importOpen && (
        <Suspense fallback={null}>
          <ImportSyncModal
            loading={loading}
            hasExistingBuild={Boolean(calc?.ok)}
            onClose={() => setImportOpen(false)}
            onStartExternalSync={() => setAwaitingExternalSync(true)}
            onImport={(input, options) => handleImportBuildText(input, options)}
          />
        </Suspense>
      )}

      {/* 全局 Ctrl+V 装备极速试穿对比弹窗 */}
      {quickPasteItemRaw !== null && (
        <Suspense fallback={null}>
          <QuickPasteCompareModal
            rawText={quickPasteItemRaw}
            xml={xml}
            calc={calc}
            treeMeta={treeMeta}
            termMode={termMode}
            loading={loading}
            onClose={() => setQuickPasteItemRaw(null)}
            onEquip={(slotName, englishItemText) => {
              setQuickPasteItemRaw(null);
              void handleMutate({
                equipItem: { slotName, rawText: englishItemText }
              });
            }}
            onSocketJewel={(nodeId, englishItemText) => {
              setQuickPasteItemRaw(null);
              void handleMutate({
                socketJewel: { nodeId, rawText: englishItemText }
              });
            }}
          />
        </Suspense>
      )}

      {/* 分享码输出弹窗 */}
      {shareCodeModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4">
          <div className="w-full max-w-lg max-h-[92dvh] overflow-y-auto bg-[#111310] border border-[#363C31] p-3 sm:p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[#252922] pb-2">
              <span className="text-xs font-semibold text-[#FFB800]">
                PoB2 分享码（可直接发给好友或粘贴至 pob.cool / PoB2 桌面端）
              </span>
              <button
                type="button"
                onClick={() => setShareCodeModal(null)}
                className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              readOnly
              rows={6}
              value={shareCodeModal}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full bg-[#0B0C0A] border border-[#252922] p-2.5 text-xs text-[#00E676] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShareCodeModal(null)}
                className="px-4 py-1.5 text-xs font-medium bg-[#FFB800] text-[#0B0C0A] cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
      {historyOpen && (
        <Suspense fallback={null}>
          <BuildHistoryDrawer
          items={historyItems}
          activeId={activeHistoryId}
          canSaveCurrent={Boolean(xml && calc?.ok)}
          defaultSnapshotTitle={
            calc?.state
              ? `${calc.state.classNameZhTw || calc.state.className}${
                  calc.state.ascendClassName && calc.state.ascendClassName !== 'None'
                    ? ` · ${calc.state.ascendClassNameZhTw || calc.state.ascendClassName}`
                    : ''
                }${
                  calc.buildInfo.mainSkillNameZhTw || calc.buildInfo.mainSkillName
                    ? ` · ${calc.buildInfo.mainSkillNameZhTw || calc.buildInfo.mainSkillName}`
                    : ''
                }`
              : '构筑快照'
          }
          loading={loading}
          termMode={termMode}
          onClose={() => setHistoryOpen(false)}
          onSwitch={async (id, autoClose) => {
            setLoading(true);
            try {
              const res = await loadBuildHistoryApi(id);
              applyCalcResult(res, false);
              setActiveHistoryId(id);
              const list = await fetchBuildHistoryApi();
              setHistoryItems(list);
              if (autoClose) setHistoryOpen(false);
              showNotice('ok', `已切换构筑「${res.historyItem?.title || '历史构筑'}」`);
            } catch (err) {
              showNotice('err', (err as Error).message);
            } finally {
              setLoading(false);
            }
          }}
          onSaveSnapshot={async (title) => {
            if (!xml || !calc?.ok) return;
            const saved = await saveBuildHistoryApi({
              title,
              sourceFormat: 'snapshot',
              xml,
              calc
            });
            setActiveHistoryId(saved.id);
            const list = await fetchBuildHistoryApi();
            setHistoryItems(list);
            showNotice('ok', `已保存快照「${saved.title}」`);
          }}
          onRename={async (id, title) => {
            await updateBuildHistoryApi(id, { title });
            const list = await fetchBuildHistoryApi();
            setHistoryItems(list);
          }}
          onTogglePin={async (id, nextPinned) => {
            await updateBuildHistoryApi(id, { pinned: nextPinned });
            const list = await fetchBuildHistoryApi();
            setHistoryItems(list);
          }}
          onDelete={async (id) => {
            await deleteBuildHistoryApi(id);
            if (activeHistoryId === id) setActiveHistoryId(null);
            const list = await fetchBuildHistoryApi();
            setHistoryItems(list);
            showNotice('ok', '已移除该历史记录');
          }}
        />
        </Suspense>
      )}
    </div>
  );
}
