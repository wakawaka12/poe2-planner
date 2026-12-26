import { useEffect, useRef, useState } from 'react';
import {
  ClipboardPaste,
  ExternalLink,
  Upload,
  X
} from 'lucide-react';
import {
  detectClipboardPayload,
  isBuildPayloadKind
} from '../utils/clipboardDetect';

interface ImportSyncModalProps {
  loading: boolean;
  hasExistingBuild: boolean;
  initialInput?: string;
  onClose: () => void;
  onStartExternalSync: () => void;
  onImport: (
    input: string,
    options: { keepPrev: boolean; fileName?: string; sourceLabel?: string }
  ) => Promise<boolean>;
}

export function ImportSyncModal({
  loading,
  hasExistingBuild,
  initialInput = '',
  onClose,
  onStartExternalSync,
  onImport
}: ImportSyncModalProps) {
  const [input, setInput] = useState(initialInput);
  const [fileName, setFileName] = useState('');
  const [keepPrev, setKeepPrev] = useState(hasExistingBuild);
  const [clipboardHint, setClipboardHint] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setKeepPrev(hasExistingBuild);
  }, [hasExistingBuild]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleFileSelected = async (file: File) => {
    try {
      const text = await file.text();
      if (!text.trim()) {
        setClipboardHint(`文件「${file.name}」内容为空`);
        return;
      }
      setInput(text);
      setFileName(file.name);
      setClipboardHint('');
    } catch (err) {
      setClipboardHint(`读取文件失败：${(err as Error).message}`);
    }
  };

  const handleOpenPobCool = () => {
    window.open('https://pob.cool', '_blank', 'noopener,noreferrer');
    onStartExternalSync();
    setClipboardHint('已打开 pob.cool，复制分享码后切回本页即可自动识别，或直接点击下方读取。');
  };

  const handleReadClipboardAndSync = async () => {
    setClipboardHint('');
    if (!navigator.clipboard?.readText) {
      setClipboardHint('当前浏览器不支持自动读取剪贴板，请在下方输入框直接按 Ctrl+V 粘贴。');
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setClipboardHint('剪贴板为空，请先在 pob.cool 复制 PoB2 分享码。');
        return;
      }
      const detected = detectClipboardPayload(text);
      if (!isBuildPayloadKind(detected.kind)) {
        setClipboardHint(
          detected.kind === 'game_item'
            ? '检测到剪贴板里是游戏内装备文本，关闭弹窗后在任意位置按 Ctrl+V 即可极速试穿对比。'
            : '剪贴板里未检测到 PoB2 分享码、XML、.build 或 pobb.in/poe2db.tw 链接。'
        );
        return;
      }
      const ok = await onImport(text, {
        keepPrev: hasExistingBuild && keepPrev,
        sourceLabel: '剪贴板同步'
      });
      if (ok) {
        setInput('');
        setFileName('');
        onClose();
      }
    } catch {
      setClipboardHint('无法读取剪贴板（可能未授予权限），请在下方输入框按 Ctrl+V 粘贴后确认导入。');
    }
  };

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if (!trimmed) return;
    const ok = await onImport(trimmed, {
      keepPrev: hasExistingBuild && keepPrev,
      fileName: fileName || undefined
    });
    if (ok) {
      setInput('');
      setFileName('');
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const file = e.dataTransfer.files?.[0];
          if (file) void handleFileSelected(file);
        }}
        className="w-full max-w-lg max-h-[92dvh] overflow-y-auto bg-[#111310] border border-[#363C31] p-3 sm:p-4 space-y-3 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#252922] pb-2">
          <span className="text-xs font-semibold text-[#FFB800]">
            同步 / 导入构筑（pob.cool / 分享码 / .build / XML）
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* pob.cool 免装网页版同步卡片 */}
        <div className="bg-[#0F1B14] border border-[#1E442A] p-3 space-y-2.5 text-xs">
          <div className="font-semibold text-[#00E676]">
            免装软件 · 通过网页版 PoB2 (pob.cool) 同步角色
          </div>
          <ol className="text-[11px] text-[#A8B0A0] space-y-1 list-decimal list-inside leading-relaxed">
            <li>点右侧按钮在新标签页打开 <span className="text-[#E6E8E3]">pob.cool</span></li>
            <li>在 Import 页授权 GGG 拉取角色，再点 <span className="text-[#E6E8E3]">Export → Copy</span> 复制分享码</li>
            <li>切回本页自动识别弹出同步条，或在页面任意位置按 <span className="text-[#FFB800]">Ctrl+V</span> 立即同步</li>
          </ol>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={handleOpenPobCool}
              className="px-2.5 py-1.5 text-[11px] font-semibold bg-[#00E676] text-[#0B0C0A] hover:bg-[#19f089] cursor-pointer flex items-center gap-1"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              打开 pob.cool 同步 ↗
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleReadClipboardAndSync()}
              className="px-2.5 py-1.5 text-[11px] bg-[#171A15] border border-[#2F5E3D] text-[#E6E8E3] hover:border-[#00E676] disabled:opacity-40 cursor-pointer flex items-center gap-1"
            >
              <ClipboardPaste className="w-3.5 h-3.5 text-[#00E676]" />
              读取剪贴板并同步
            </button>
          </div>
          {clipboardHint && (
            <div className="text-[11px] text-[#FFB800] pt-0.5">{clipboardHint}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#171A15] border border-dashed border-[#363C31] px-3 py-2 text-xs">
          <input
            ref={fileInputRef}
            type="file"
            accept=".build,.json,.xml,.txt"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFileSelected(file);
              e.currentTarget.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-2.5 py-1 bg-[#221E12] border border-[#FFB800] text-[#FFB800] hover:bg-[#2F2815] cursor-pointer flex items-center gap-1.5 shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            选择本地 .build / .xml 文件
          </button>
          <span className="text-[11px] text-[#8E9587] truncate">
            {fileName ? (
              <span className="text-[#00E676]">已载入：{fileName}</span>
            ) : (
              '或直接将 .build 文件拖放到此处 / 在下方粘贴内容'
            )}
          </span>
        </div>

        <textarea
          rows={5}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (fileName) setFileName('');
          }}
          placeholder="粘贴 .build JSON 内容、PoB2 分享码、完整 XML，或 https://pobb.in/... / https://poe2db.tw/pob/..."
          className="w-full bg-[#0B0C0A] border border-[#252922] p-2.5 text-xs text-[#E6E8E3] placeholder-[#5A6055] focus:outline-none focus:border-[#FFB800]"
        />

        {hasExistingBuild && (
          <label className="flex items-center gap-2 text-[11px] text-[#A8B0A0] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={keepPrev}
              onChange={(e) => setKeepPrev(e.target.checked)}
              className="accent-[#00E676]"
            />
            <span>保留当前构筑作为基准，同步后在右侧显示 DPS / EHP 增减对比</span>
          </label>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs bg-[#171A15] border border-[#252922] text-[#8E9587] hover:text-[#E6E8E3] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={loading || !input.trim()}
            onClick={() => void handleSubmit()}
            className="px-4 py-1.5 text-xs font-medium bg-[#FFB800] text-[#0B0C0A] disabled:opacity-40 cursor-pointer"
          >
            确认同步 / 导入
          </button>
        </div>
      </div>
    </div>
  );
}
