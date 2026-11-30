import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type {
  BuildMutations,
  CalcResult,
  GemMetaItem,
  RuneMetaItem,
  TreeMetaResponse,
  TreeNodeView,
  UniqueItemTemplate,
  UniqueJewelTemplate
} from '@poe2-planner/shared';
import {
  exportBuildApi,
  fetchBlankBuild,
  fetchGemsMeta,
  fetchJewelsMeta,
  fetchRunesMeta,
  fetchSampleBuild,
  fetchTreeMeta,
  fetchUniquesMeta,
  importBuild,
  mutateBuild
} from './api';
import { EquipmentWorkbench } from './components/EquipmentWorkbench';
import { JewelSocketModal } from './components/JewelSocketModal';
import { LeftPanel } from './components/LeftPanel';
import { PassiveTreeCanvas } from './components/PassiveTreeCanvas';
import { StatsPanel } from './components/StatsPanel';
import { TopBar } from './components/TopBar';
import type { TermScriptMode } from './utils/search';
import { pruneDisconnectedNodes } from './utils/treeGraph';

export function App() {
  const [treeMeta, setTreeMeta] = useState<TreeMetaResponse | null>(null);
  const [gemsMeta, setGemsMeta] = useState<GemMetaItem[]>([]);
  const [jewelsMeta, setJewelsMeta] = useState<UniqueJewelTemplate[]>([]);
  const [uniquesMeta, setUniquesMeta] = useState<UniqueItemTemplate[]>([]);
  const [runesMeta, setRunesMeta] = useState<RuneMetaItem[]>([]);
  const [mainView, setMainView] = useState<'tree' | 'equipment'>('tree');
  const [activeJewelNodeId, setActiveJewelNodeId] = useState<number | null>(null);
  const [xml, setXml] = useState<string>('');
  const [calc, setCalc] = useState<CalcResult | null>(null);
  const [prevCalc, setPrevCalc] = useState<CalcResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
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

  // 导入弹窗
  const [importOpen, setImportOpen] = useState(false);
  const [importInput, setImportInput] = useState('');

  // 分享码弹窗（确保无剪贴板权限也能直接复制）
  const [shareCodeModal, setShareCodeModal] = useState<string | null>(null);

  const showNotice = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  };

  const applyCalcResult = (next: CalcResult, keepPrev = true) => {
    if (!next.ok) {
      showNotice('err', next.error || 'PoB2 计算返回错误');
      return;
    }
    if (keepPrev && calc) {
      setPrevCalc(calc);
    } else if (!keepPrev) {
      setPrevCalc(null);
    }
    setCalc(next);
    if (next.xml) setXml(next.xml);
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [tree, gems, jewelsRes, uniquesRes, runesRes, sample] = await Promise.all([
          fetchTreeMeta(),
          fetchGemsMeta(),
          fetchJewelsMeta(),
          fetchUniquesMeta(),
          fetchRunesMeta(),
          fetchSampleBuild()
        ]);
        if (!active) return;
        setTreeMeta(tree);
        setGemsMeta(gems.gems);
        setJewelsMeta(jewelsRes.jewels);
        setUniquesMeta(uniquesRes.uniques);
        setRunesMeta(runesRes.runes);
        if (sample.ok) {
          setCalc(sample);
          if (sample.xml) setXml(sample.xml);
        } else {
          showNotice('err', sample.error || '示范构筑初始化失败');
        }
      } catch (err) {
        if (active) showNotice('err', (err as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    const handleDeallocateJewelNode = (nodeId: number) => {
    if (!calc?.state || !treeMeta) return;
    const nodeById = new Map<number, TreeNodeView>();
    for (const n of treeMeta.nodes) nodeById.set(n.id, n);
    const cls = treeMeta.classes.find((c) => c.name === calc.state!.className);
    const roots = cls?.startNodeId ? [cls.startNodeId] : [];
    const nextSet = new Set(calc.state.tree.nodes);
    nextSet.delete(nodeId);
    const pruned = pruneDisconnectedNodes(roots, nextSet, nodeById);
    void handleMutate({
      tree: {
        nodes: [...pruned],
        weaponSet1Nodes: calc.state.tree.weaponSet1Nodes.filter((id) => pruned.has(id)),
        weaponSet2Nodes: calc.state.tree.weaponSet2Nodes.filter((id) => pruned.has(id))
      }
    });
  };

  return () => {
      active = false;
    };
  }, []);

  const handleMutate = async (mutations: BuildMutations) => {
    if (!xml) return;
    setLoading(true);
    try {
      const next = await mutateBuild(xml, mutations);
      applyCalcResult(next, true);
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
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleImportSubmit = async () => {
    const trimmed = importInput.trim();
    if (!trimmed) return;
    setLoading(true);
    try {
      const next = await importBuild(trimmed);
      applyCalcResult(next, false);
      setImportOpen(false);
      setImportInput('');
      showNotice('ok', '构筑导入成功');
    } catch (err) {
      showNotice('err', (err as Error).message);
    } finally {
      setLoading(false);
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
    const roots = cls?.startNodeId ? [cls.startNodeId] : [];
    const nextSet = new Set(calc.state.tree.nodes);
    nextSet.delete(nodeId);
    const pruned = pruneDisconnectedNodes(roots, nextSet, nodeById);
    void handleMutate({
      tree: {
        nodes: [...pruned],
        weaponSet1Nodes: calc.state.tree.weaponSet1Nodes.filter((id) => pruned.has(id)),
        weaponSet2Nodes: calc.state.tree.weaponSet2Nodes.filter((id) => pruned.has(id))
      }
    });
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0B0C0A] text-[#E6E8E3] overflow-hidden">
      <TopBar
        buildState={calc?.state ?? null}
        classes={treeMeta?.classes ?? []}
        loading={loading}
        termMode={termMode}
        mainView={mainView}
        equippedCount={calc?.state?.items.filter((i) => i.id > 0).length ?? 0}
        onChangeMainView={setMainView}
        onChangeTermMode={handleChangeTermMode}
        onMutate={(m) => void handleMutate(m)}
        onLoadSample={() => void handleLoadSample()}
        onLoadBlank={() => void handleLoadBlank()}
        onOpenImport={() => setImportOpen(true)}
        onExport={(fmt) => void handleExport(fmt)}
      />

      {notice && (
        <div
          className={`px-4 py-1.5 text-xs border-b flex items-center justify-between ${
            notice.kind === 'err'
              ? 'bg-[#241212] border-[#FF3B30] text-[#FF3B30]'
              : 'bg-[#122016] border-[#00E676] text-[#00E676]'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="hover:opacity-75 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LeftPanel
          buildState={calc?.state ?? null}
          gemsMeta={gemsMeta}
          runesMeta={runesMeta}
          loading={loading}
          termMode={termMode}
          onMutate={(m) => void handleMutate(m)}
          onOpenJewelSocket={(nid) => setActiveJewelNodeId(nid)}
          onOpenEquipmentWorkbench={() => setMainView('equipment')}
        />

        {mainView === 'tree' ? (
          <PassiveTreeCanvas
            treeMeta={treeMeta}
            buildState={calc?.state ?? null}
            loading={loading}
            termMode={termMode}
            onMutate={(m) => void handleMutate(m)}
            onOpenJewelSocket={(nid) => setActiveJewelNodeId(nid)}
          />
        ) : (
          <EquipmentWorkbench
            buildState={calc?.state ?? null}
            runesMeta={runesMeta}
            uniquesMeta={uniquesMeta}
            loading={loading}
            termMode={termMode}
            onMutate={(m) => void handleMutate(m)}
            onOpenJewelSocket={(nid) => setActiveJewelNodeId(nid)}
          />
        )}

        <StatsPanel calc={calc} prevCalc={prevCalc} termMode={termMode} />
      </div>

      {activeJewelNodeId !== null && (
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
      )}

      {/* 导入构筑弹窗 */}
      {importOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#111310] border border-[#363C31] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[#252922] pb-2">
              <span className="text-xs font-semibold text-[#FFB800]">
                导入 PoB2 构筑（分享码 / XML / pobb.in / poe2db.tw 链接）
              </span>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={6}
              value={importInput}
              onChange={(e) => setImportInput(e.target.value)}
              placeholder="粘贴 PoB2 分享码、完整 XML，或 https://pobb.in/... / https://poe2db.tw/pob/..."
              className="w-full bg-[#0B0C0A] border border-[#252922] p-2.5 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-3 py-1.5 text-xs bg-[#171A15] border border-[#252922] text-[#8E9587] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={loading || !importInput.trim()}
                onClick={() => void handleImportSubmit()}
                className="px-4 py-1.5 text-xs font-medium bg-[#FFB800] text-[#0B0C0A] disabled:opacity-40 cursor-pointer"
              >
                确认导入
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 分享码输出弹窗 */}
      {shareCodeModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#111310] border border-[#363C31] p-4 space-y-3">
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
    </div>
  );
}
