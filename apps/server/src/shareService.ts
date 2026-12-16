import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CalcResult, ShareBuildMeta } from '@poe2-planner/shared';
import { extractHistorySummaryMetrics } from './buildHistoryService.js';

const SHARE_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const VALID_CODE_RE = /^[A-Za-z0-9]{6,12}$/;

export interface ShareRecord {
  version: 1;
  meta: ShareBuildMeta;
  xml: string;
}

function generateShortCode(length = 8): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += SHARE_CODE_ALPHABET[bytes[i] % SHARE_CODE_ALPHABET.length];
  }
  return out;
}

/**
 * 构筑 8 位短链快照存储服务（存储于 data/shares/<code>.json）
 */
export class ShareService {
  private readonly sharesDir: string;
  private readonly dedupByHash = new Map<string, string>();
  private readonly writeQueues = new Map<string, Promise<void>>();

  constructor(repoRoot: string, opts?: { sharesDir?: string }) {
    this.sharesDir = opts?.sharesDir ?? join(repoRoot, 'data', 'shares');
  }

  private getFilePath(code: string): string {
    return join(this.sharesDir, `${code}.json`);
  }

  private hashContent(title: string, xml: string): string {
    return createHash('sha256').update(`${title}\0${xml}`).digest('hex');
  }

  async create(input: { title?: string; xml: string; calc: CalcResult }): Promise<ShareBuildMeta> {
    const cleanXml = input.xml.trim();
    const metrics = extractHistorySummaryMetrics(input.calc);
    const defaultTitle =
      `${metrics.classNameZhTw || metrics.className}` +
      (metrics.ascendClassName && metrics.ascendClassName !== 'None'
        ? ` · ${metrics.ascendClassNameZhTw || metrics.ascendClassName}`
        : '') +
      (metrics.mainSkillNameZhTw || metrics.mainSkillName
        ? ` · ${metrics.mainSkillNameZhTw || metrics.mainSkillName}`
        : '');
    const title = (input.title || '').trim().slice(0, 80) || defaultTitle || 'PoE2 分享构筑';
    const contentHash = this.hashContent(title, cleanXml);

    const existingCode = this.dedupByHash.get(contentHash);
    if (existingCode) {
      const existing = await this.get(existingCode);
      if (existing) {
        return existing.meta;
      }
      this.dedupByHash.delete(contentHash);
    }

    await mkdir(this.sharesDir, { recursive: true });
    let code = '';
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const candidate = generateShortCode(8);
      try {
        await readFile(this.getFilePath(candidate), 'utf8');
      } catch {
        code = candidate;
        break;
      }
    }
    if (!code) {
      throw new Error('生成短链编号失败，请重试');
    }

    const meta: ShareBuildMeta = {
      code,
      title,
      createdAt: new Date().toISOString(),
      views: 0,
      ...metrics
    };
    const record: ShareRecord = {
      version: 1,
      meta,
      xml: cleanXml
    };

    await this.writeAtomic(code, record);
    this.dedupByHash.set(contentHash, code);
    return meta;
  }

  async get(code: string): Promise<ShareRecord | null> {
    const clean = (code || '').trim();
    if (!VALID_CODE_RE.test(clean)) return null;
    try {
      const raw = await readFile(this.getFilePath(clean), 'utf8');
      const parsed = JSON.parse(raw) as Partial<ShareRecord>;
      if (parsed.meta && typeof parsed.xml === 'string' && parsed.meta.code === clean) {
        return parsed as ShareRecord;
      }
    } catch {
      return null;
    }
    return null;
  }

  async getAndIncrementViews(code: string): Promise<ShareRecord | null> {
    const rec = await this.get(code);
    if (!rec) return null;
    const updated: ShareRecord = {
      ...rec,
      meta: {
        ...rec.meta,
        views: (rec.meta.views || 0) + 1
      }
    };
    await this.writeAtomic(rec.meta.code, updated);
    return updated;
  }

  private async writeAtomic(code: string, record: ShareRecord): Promise<void> {
    const filePath = this.getFilePath(code);
    const prev = this.writeQueues.get(code) ?? Promise.resolve();
    const next = prev.then(async () => {
      await mkdir(this.sharesDir, { recursive: true });
      const tmp = `${filePath}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmp, JSON.stringify(record), 'utf8');
      await rename(tmp, filePath);
    });
    this.writeQueues.set(code, next.catch(() => undefined));
    await next;
  }
}
