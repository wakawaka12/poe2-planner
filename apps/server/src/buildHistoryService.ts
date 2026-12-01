import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  BuildHistorySource,
  BuildHistorySummary,
  CalcResult
} from '@poe2-planner/shared';

const MAX_UNPINNED_ITEMS = 80;

export interface BuildHistoryRecord {
  summary: BuildHistorySummary;
  xml: string;
}

interface BuildHistoryStoreFile {
  version: 1;
  records: BuildHistoryRecord[];
}

export function extractHistorySummaryMetrics(
  calc: CalcResult
): Omit<BuildHistorySummary, 'id' | 'title' | 'sourceFormat' | 'pinned' | 'createdAt' | 'updatedAt'> {
  const className = calc.buildInfo?.className || calc.state?.className || 'Witch';
  const ascendClassName =
    calc.buildInfo?.ascendancyName || calc.state?.ascendClassName || 'None';
  const level = Number(calc.buildInfo?.level || calc.state?.level || 1);
  const totalDps = Math.max(
    Number(calc.offence?.combinedDps || 0),
    Number(calc.offence?.totalDps || 0)
  );
  const effectiveHitPool = Number(calc.defence?.effectiveHitPool || 0);
  const nodeCount = calc.state?.tree?.nodes?.length ?? 0;
  const skillCount = calc.state?.skills?.length ?? 0;
  const itemCount = calc.state?.items?.filter((i) => i.id > 0).length ?? 0;

  return {
    className,
    classNameZhTw: calc.state?.classNameZhTw,
    ascendClassName,
    ascendClassNameZhTw: calc.state?.ascendClassNameZhTw,
    level,
    mainSkillName: calc.buildInfo?.mainSkillName || undefined,
    mainSkillNameZhTw: calc.buildInfo?.mainSkillNameZhTw || undefined,
    totalDps,
    effectiveHitPool,
    nodeCount,
    skillCount,
    itemCount
  };
}

function sortSummaries(records: BuildHistoryRecord[]): BuildHistorySummary[] {
  return [...records]
    .sort((a, b) => {
      const pinDiff = (b.summary.pinned ? 1 : 0) - (a.summary.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      return b.summary.updatedAt.localeCompare(a.summary.updatedAt);
    })
    .map((r) => r.summary);
}

/**
 * 历史 BD 持久化存储服务（保存于 D 盘 data/history/builds.json）
 */
export class BuildHistoryService {
  private readonly historyDir: string;
  private readonly filePath: string;
  private cached: BuildHistoryRecord[] | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(repoRoot: string, opts?: { historyDir?: string }) {
    this.historyDir = opts?.historyDir ?? join(repoRoot, 'data', 'history');
    this.filePath = join(this.historyDir, 'builds.json');
  }

  private async ensureLoaded(): Promise<BuildHistoryRecord[]> {
    if (this.cached !== null) return this.cached;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<BuildHistoryStoreFile>;
      if (Array.isArray(parsed.records)) {
        this.cached = parsed.records.filter(
          (r): r is BuildHistoryRecord =>
            Boolean(r && r.summary && typeof r.summary.id === 'string' && typeof r.xml === 'string')
        );
        return this.cached;
      }
    } catch {
      // 首次无文件时初始化为空列表
    }
    this.cached = [];
    return this.cached;
  }

  private async persist(records: BuildHistoryRecord[]): Promise<void> {
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(this.historyDir, { recursive: true });
      const payload: BuildHistoryStoreFile = { version: 1, records };
      const tmpPath = `${this.filePath}.tmp`;
      const json = JSON.stringify(payload, null, 2);
      await writeFile(tmpPath, json, 'utf8');
      try {
        await rename(tmpPath, this.filePath);
      } catch {
        await writeFile(this.filePath, json, 'utf8');
      }
    });
    await this.writeQueue;
  }

  async list(): Promise<BuildHistorySummary[]> {
    const records = await this.ensureLoaded();
    return sortSummaries(records);
  }

  async get(id: string): Promise<BuildHistoryRecord | null> {
    const records = await this.ensureLoaded();
    return records.find((r) => r.summary.id === id) ?? null;
  }

  async save(input: {
    id?: string;
    title?: string;
    sourceFormat?: BuildHistorySource;
    xml: string;
    calc: CalcResult;
    pinned?: boolean;
  }): Promise<BuildHistorySummary> {
    const records = await this.ensureLoaded();
    const metrics = extractHistorySummaryMetrics(input.calc);
    const now = new Date().toISOString();

    if (input.id) {
      const idx = records.findIndex((r) => r.summary.id === input.id);
      if (idx >= 0) {
        const prev = records[idx];
        const nextTitle =
          input.title && input.title.trim() ? input.title.trim() : prev.summary.title;
        const nextSummary: BuildHistorySummary = {
          ...prev.summary,
          ...metrics,
          title: nextTitle,
          pinned: input.pinned !== undefined ? input.pinned : prev.summary.pinned,
          updatedAt: now
        };
        records[idx] = { summary: nextSummary, xml: input.xml };
        await this.persist(records);
        return nextSummary;
      }
    }

    const defaultTitle = `${metrics.classNameZhTw || metrics.className}${
      metrics.ascendClassName !== 'None'
        ? ` · ${metrics.ascendClassNameZhTw || metrics.ascendClassName}`
        : ''
    }${metrics.mainSkillNameZhTw || metrics.mainSkillName ? ` · ${metrics.mainSkillNameZhTw || metrics.mainSkillName}` : ''}`;

    const summary: BuildHistorySummary = {
      id: randomBytes(6).toString('hex'),
      title: input.title && input.title.trim() ? input.title.trim() : defaultTitle,
      sourceFormat: input.sourceFormat ?? 'snapshot',
      ...metrics,
      pinned: Boolean(input.pinned),
      createdAt: now,
      updatedAt: now
    };

    records.unshift({ summary, xml: input.xml });

    // 超出上限时仅淘汰最旧的未置顶记录，绝不自动清理置顶构筑
    const pinned = records.filter((r) => r.summary.pinned);
    const unpinned = records
      .filter((r) => !r.summary.pinned)
      .sort((a, b) => b.summary.updatedAt.localeCompare(a.summary.updatedAt))
      .slice(0, MAX_UNPINNED_ITEMS);
    this.cached = [...pinned, ...unpinned];
    await this.persist(this.cached);
    return summary;
  }

  async updateMeta(
    id: string,
    patch: { title?: string; pinned?: boolean }
  ): Promise<BuildHistorySummary | null> {
    const records = await this.ensureLoaded();
    const idx = records.findIndex((r) => r.summary.id === id);
    if (idx < 0) return null;
    const prev = records[idx];
    const nextSummary: BuildHistorySummary = {
      ...prev.summary,
      ...(patch.title !== undefined && patch.title.trim()
        ? { title: patch.title.trim() }
        : {}),
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      updatedAt: new Date().toISOString()
    };
    records[idx] = { ...prev, summary: nextSummary };
    await this.persist(records);
    return nextSummary;
  }

  async remove(id: string): Promise<boolean> {
    const records = await this.ensureLoaded();
    const next = records.filter((r) => r.summary.id !== id);
    if (next.length === records.length) return false;
    this.cached = next;
    await this.persist(this.cached);
    return true;
  }
}
