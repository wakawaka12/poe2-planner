import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type {
  AnointRankResult,
  BuildMutations,
  BuildState,
  CalcResult,
  DamageAnalysisResult,
  NodePowerResult
} from '@poe2-planner/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKER_PKG_DIR = join(__dirname, '..');
const REPO_ROOT = join(WORKER_PKG_DIR, '..', '..');

export interface PobWorkerOptions {
  luajitBin?: string;
  pobSrcDir?: string;
  pobRuntimeDir?: string;
  bridgeScript?: string;
  startupTimeoutMs?: number;
  requestTimeoutMs?: number;
  batchTimeoutMs?: number;
}

export interface InjectItemInput {
  slotName?: string;
  rawText: string;
}

export interface GemCatalogEntry {
  description: string;
  tagString: string;
  pobGemId?: string;
  gameId?: string;
  variantId?: string;
  grantedEffectId?: string;
  isSupport?: boolean;
  tier?: number;
  gemFamily?: string;
  naturalMaxLevel?: number;
}

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  startedAt: number;
}

/**
 * PoB2 Headless LuaJIT 常驻计算进程封装
 * 通过 stdio NDJSON 与 HeadlessBridge.lua 通信，支持超时熔断与崩溃自愈
 */
export class PobWorkerPool {
  private readonly luajitBin: string;
  private readonly pobSrcDir: string;
  private readonly pobRuntimeDir: string;
  private readonly bridgeScript: string;
  private readonly startupTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly batchTimeoutMs: number;

  private proc: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<void> | null = null;
  private seq = 0;
  private pending = new Map<string, PendingRequest>();
  private stderrTail: string[] = [];
  private closed = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(options: PobWorkerOptions = {}) {
    this.luajitBin =
      options.luajitBin ??
      process.env.POB_LUAJIT_BIN ??
      join(REPO_ROOT, 'tools', 'luajit', 'luajit.exe');
    this.pobSrcDir =
      options.pobSrcDir ??
      process.env.POB_SRC_DIR ??
      join(REPO_ROOT, 'vendor', 'PathOfBuilding-PoE2', 'src');
    this.pobRuntimeDir =
      options.pobRuntimeDir ??
      process.env.POB_RUNTIME_DIR ??
      join(REPO_ROOT, 'vendor', 'PathOfBuilding-PoE2', 'runtime');
    this.bridgeScript =
      options.bridgeScript ?? join(WORKER_PKG_DIR, 'lua', 'HeadlessBridge.lua');
    const envStartupTimeout = Number(process.env.POB_STARTUP_TIMEOUT_MS);
    this.startupTimeoutMs =
      options.startupTimeoutMs ??
      (Number.isFinite(envStartupTimeout) && envStartupTimeout > 0 ? envStartupTimeout : 20000);
    const envTimeout = Number(process.env.POB_REQUEST_TIMEOUT_MS);
    this.requestTimeoutMs =
      options.requestTimeoutMs ??
      (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : 15000);
    const envBatchTimeout = Number(process.env.POB_BATCH_TIMEOUT_MS);
    this.batchTimeoutMs =
      options.batchTimeoutMs ??
      (Number.isFinite(envBatchTimeout) && envBatchTimeout > 0 ? envBatchTimeout : 30000);
  }

  async start(): Promise<void> {
    if (this.readyPromise) {
      return this.readyPromise;
    }
    this.closed = false;
    this.stderrTail = [];

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const env = {
        ...process.env,
        LUA_PATH: '../runtime/lua/?.lua;../runtime/lua/?/init.lua;?.lua;;',
        LUA_CPATH:
          process.platform === 'win32'
            ? '../runtime/?.dll;?.dll;;'
            : '../runtime/?.so;?.so;/usr/local/lib/lua/5.1/?.so;/usr/lib64/lua/5.1/?.so;;',
        PATH: `${this.pobRuntimeDir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`
      };

      const child = spawn(this.luajitBin, [this.bridgeScript], {
        cwd: this.pobSrcDir,
        env,
        stdio: ['pipe', 'pipe', 'pipe']
      });
      this.proc = child;

      let settled = false;
      const startupTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.killCurrentProc();
          reject(
            new Error(
              `PoB2 Worker 启动超时 (${this.startupTimeoutMs}ms): ${this.stderrTail.join(' | ')}`
            )
          );
        }
      }, this.startupTimeoutMs);

      const rlErr = createInterface({ input: child.stderr });
      rlErr.on('line', (line) => {
        this.stderrTail.push(line);
        if (this.stderrTail.length > 30) this.stderrTail.shift();
      });

      const rlOut = createInterface({ input: child.stdout });
      rlOut.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          if (!settled) {
            settled = true;
            clearTimeout(startupTimer);
            resolve();
          }
          return;
        }

        const id = typeof msg.id === 'string' ? msg.id : '';
        const pendingReq = this.pending.get(id);
        if (pendingReq) {
          clearTimeout(pendingReq.timer);
          this.pending.delete(id);
          pendingReq.resolve(msg);
        }
      });

      child.on('exit', (code) => {
        if (this.proc === child) {
          this.proc = null;
          this.readyPromise = null;
        }
        if (!settled) {
          settled = true;
          clearTimeout(startupTimer);
          reject(
            new Error(
              `PoB2 Worker 启动阶段异常退出 (code=${code}): ${this.stderrTail.join(' | ')}`
            )
          );
        }
        if (this.proc === null || this.proc === child) {
          for (const [id, req] of this.pending.entries()) {
            clearTimeout(req.timer);
            this.pending.delete(id);
            req.reject(new Error(`PoB2 Worker 进程意外退出 (code=${code})`));
          }
        }
      });
    });

    return this.readyPromise;
  }

  private killCurrentProc(): void {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
    this.readyPromise = null;
  }

  private async sendOnce(
    payload: Record<string, unknown>,
    timeoutMs: number
  ): Promise<{ msg: Record<string, unknown>; durationMs: number }> {
    await this.start();
    if (!this.proc) {
      throw new Error('PoB2 Worker 不可用');
    }

    this.seq += 1;
    const id = String(this.seq);
    const startedAt = performance.now();

    const msg = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.killCurrentProc();
        reject(new Error(`PoB2 计算超时 (${timeoutMs}ms)，已重置 Worker`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer, startedAt });
      this.proc!.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
    });

    return {
      msg,
      durationMs: Math.round(performance.now() - startedAt)
    };
  }

  private async sendRequest(
    payload: Record<string, unknown>,
    timeoutMs = this.requestTimeoutMs
  ): Promise<{ msg: Record<string, unknown>; durationMs: number }> {
    const task = this.queue.then(async () => {
      if (this.closed) {
        throw new Error('PobWorkerPool 已关闭');
      }
      let result = await this.sendOnce(payload, timeoutMs);
      const errText = typeof result.msg.error === 'string' ? result.msg.error : '';
      // 若常驻 LuaJIT 状态在切构筑后发生模块内部报错，重启干净 Worker 并重试一次
      if (
        result.msg.ok === false &&
        (errText.includes('Modules/') || errText.includes('Classes/'))
      ) {
        this.killCurrentProc();
        result = await this.sendOnce(payload, timeoutMs);
      }
      return result;
    });

    this.queue = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  }

  private toCalcResult(msg: Record<string, unknown>, durationMs: number): CalcResult {
    if (msg.ok !== true) {
      return {
        ok: false,
        error: String(msg.error ?? 'Unknown PoB2 error'),
        durationMs,
        buildInfo: { className: '', ascendancyName: '', level: 1, mainSkillName: '' },
        offence: {
          totalDps: 0,
          combinedDps: 0,
          hitAverage: 0,
          critChance: 0,
          critMultiplier: 0,
          speed: 0,
          hitChance: 0,
          igniteDps: 0,
          bleedDps: 0,
          poisonDps: 0,
          totalDotDps: 0
        },
        defence: {
          life: 0,
          energyShield: 0,
          mana: 0,
          spiritTotal: 0,
          spiritReserved: 0,
          armour: 0,
          evasion: 0,
          fireRes: 0,
          coldRes: 0,
          lightningRes: 0,
          chaosRes: 0,
          effectiveHitPool: 0
        }
      };
    }

    return {
      ok: true,
      durationMs,
      buildInfo: msg.buildInfo as CalcResult['buildInfo'],
      offence: msg.offence as CalcResult['offence'],
      defence: msg.defence as CalcResult['defence'],
      state: msg.state as BuildState | undefined,
      xml: typeof msg.xml === 'string' ? msg.xml : undefined
    };
  }

  async ping(): Promise<boolean> {
    const { msg } = await this.sendRequest({ action: 'ping' });
    return msg.ok === true && msg.pong === true;
  }

  async getGemCatalog(): Promise<Record<string, GemCatalogEntry>> {
    const { msg } = await this.sendRequest({ action: 'get_gem_catalog' });
    if (msg.ok !== true || !msg.catalog || typeof msg.catalog !== 'object') {
      return {};
    }
    return msg.catalog as Record<string, GemCatalogEntry>;
  }

  async evaluateXml(xml: string, injectItem?: InjectItemInput): Promise<CalcResult> {
    const { msg, durationMs } = await this.sendRequest({
      action: 'evaluate_xml',
      xml,
      injectItem
    });
    return this.toCalcResult(msg, durationMs);
  }

  async inspectXml(xml: string): Promise<CalcResult> {
    const { msg, durationMs } = await this.sendRequest({
      action: 'inspect_xml',
      xml
    });
    return this.toCalcResult(msg, durationMs);
  }

  async mutateAndEvaluate(xml: string, mutations: BuildMutations): Promise<CalcResult> {
    const { msg, durationMs } = await this.sendRequest({
      action: 'mutate_and_evaluate',
      xml,
      mutations
    });
    return this.toCalcResult(msg, durationMs);
  }

  async computeNodePower(xml: string, maxDist = 3): Promise<NodePowerResult> {
    const { msg, durationMs } = await this.sendRequest(
      { action: 'node_power', xml, maxDist },
      this.batchTimeoutMs
    );
    if (msg.ok !== true) {
      return {
        ok: false,
        error: String(msg.error ?? 'Node power calculation failed'),
        durationMs,
        maxDist,
        baseDps: 0,
        baseEhp: 0,
        evaluatedCount: 0,
        nodes: []
      };
    }
    return {
      ok: true,
      durationMs,
      maxDist: Number(msg.maxDist ?? maxDist),
      baseDps: Number(msg.baseDps ?? 0),
      baseEhp: Number(msg.baseEhp ?? 0),
      evaluatedCount: Number(msg.evaluatedCount ?? 0),
      nodes: (Array.isArray(msg.nodes) ? msg.nodes : []) as NodePowerResult['nodes']
    };
  }

  async computeAnointPower(xml: string): Promise<AnointRankResult> {
    const { msg, durationMs } = await this.sendRequest(
      { action: 'anoint_power', xml },
      this.batchTimeoutMs
    );
    if (msg.ok !== true) {
      return {
        ok: false,
        error: String(msg.error ?? 'Anoint power calculation failed'),
        durationMs,
        baseDps: 0,
        baseEhp: 0,
        evaluatedCount: 0,
        byDps: [],
        byEhp: []
      };
    }
    return {
      ok: true,
      durationMs,
      baseDps: Number(msg.baseDps ?? 0),
      baseEhp: Number(msg.baseEhp ?? 0),
      currentAnointName:
        typeof msg.currentAnointName === 'string' && msg.currentAnointName
          ? msg.currentAnointName
          : undefined,
      evaluatedCount: Number(msg.evaluatedCount ?? 0),
      byDps: (Array.isArray(msg.byDps) ? msg.byDps : []) as AnointRankResult['byDps'],
      byEhp: (Array.isArray(msg.byEhp) ? msg.byEhp : []) as AnointRankResult['byEhp']
    };
  }

  async analyzeDamage(xml: string): Promise<DamageAnalysisResult> {
    const { msg, durationMs } = await this.sendRequest(
      { action: 'damage_analysis', xml },
      this.batchTimeoutMs
    );
    if (msg.ok !== true) {
      return {
        ok: false,
        error: String(msg.error ?? 'Damage analysis failed'),
        durationMs,
        skillName: '',
        overall: {
          combinedDps: 0,
          totalDps: 0,
          totalDotDps: 0,
          averageHit: 0,
          critChance: 0,
          critMultiplier: 1,
          critEffect: 1,
          hitChance: 100,
          speed: 0,
          speedIncPct: 0,
          speedMoreMult: 1,
          dpsMultiplier: 1
        },
        stages: [],
        marginalGains: [],
        hints: []
      };
    }
    return {
      ok: true,
      durationMs,
      skillName: String(msg.skillName ?? ''),
      overall: msg.overall as DamageAnalysisResult['overall'],
      stages: (Array.isArray(msg.stages) ? msg.stages : []) as DamageAnalysisResult['stages'],
      marginalGains: (Array.isArray(msg.marginalGains)
        ? msg.marginalGains
        : []) as DamageAnalysisResult['marginalGains'],
      hints: []
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const [id, req] of this.pending.entries()) {
      clearTimeout(req.timer);
      this.pending.delete(id);
      req.reject(new Error('PobWorkerPool 已关闭'));
    }
    if (this.proc) {
      try {
        this.proc.stdin.end();
      } catch {
        // ignore
      }
      this.killCurrentProc();
    }
  }
}
