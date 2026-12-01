import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

interface CliOptions {
  host: string;
  days: number;
  out: string;
  maxErrors: number;
}

interface PendingReq {
  method: string;
  route: string;
  rawPath: string;
  time?: number;
}

interface RouteMetric {
  key: string;
  count: number;
  err4xx: number;
  err5xx: number;
  times: number[];
}

interface ErrorBucket {
  signature: string;
  count: number;
  sampleLevel: string;
  lastTime?: string;
}

interface SlowRequest {
  routeKey: string;
  statusCode: number;
  responseTime: number;
  time?: string;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    host: "my-vps",
    days: 7,
    out: "docs/ops-digest-latest.md",
    maxErrors: 20,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--host" && next) {
      opts.host = next;
      i += 1;
    } else if (arg === "--days" && next) {
      const parsed = Number.parseInt(next, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        opts.days = parsed;
      }
      i += 1;
    } else if (arg === "--out" && next) {
      opts.out = next;
      i += 1;
    } else if (arg === "--max-errors" && next) {
      const parsed = Number.parseInt(next, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        opts.maxErrors = parsed;
      }
      i += 1;
    }
  }
  return opts;
}

/** 严格脱敏：移除 IP、邮箱、poe2_uid、UUID、Cookie、Token 与敏感查询参数 */
export function sanitizeText(input: string): string {
  return (
    input
      // Bearer / Authorization / Cookie 头或键值对
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1<REDACTED>")
      .replace(
        /\b(cookie|set-cookie|authorization|client_secret|access_token|refresh_token|poe2_uid|x-client-id|session(?:id)?)\s*[:=]\s*["']?[^"'\s;,\r\n}]+["']?/gi,
        "$1=<REDACTED>"
      )
      // 敏感 query 参数
      .replace(
        /([?&](?:code|state|token|access_token|refresh_token|client_secret|session|uid)=)[^&\s"']+/gi,
        "$1<REDACTED>"
      )
      // UUID
      .replace(
        /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
        "<UUID>"
      )
      // 邮箱
      .replace(
        /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
        "<EMAIL>"
      )
      // IPv4
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<IP>")
      // IPv6（仅匹配完整 8 段或含 :: 压缩段，避免误伤 HH:MM:SS 时间戳）
      .replace(
        /(?:\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5}|(?:^|[\s"'(])(?:[0-9a-f]{1,4}:){1,7}:(?=$|[\s"')\]])|(?:^|[\s"'(])::[0-9a-f:]{1,39})/gi,
        (m) => (/^[\s"'(]/.test(m) ? `${m[0]}<IPv6>` : "<IPv6>")
      )
  );
}

/** 将请求 URL 归并成路由模板，避免动态 ID 或 query 污染聚合与泄露参数 */
function normalizeRoute(rawUrl: string): { route: string; cleanPath: string } {
  const qIndex = rawUrl.indexOf("?");
  const pathOnly = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl;
  const hasQuery = qIndex >= 0;

  let route = pathOnly
    // UUID / 长哈希 / 短码占位替换
    .replace(
      /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi,
      "/:uuid"
    )
    .replace(/(\/api\/history\/)[^/]+/g, "$1:id")
    .replace(/(\/api\/shares\/)[^/]+/g, "$1:code")
    .replace(/(\/s\/)[^/]+/g, "$1:code")
    .replace(/(\/api\/characters\/)[^/]+/g, "$1:name")
    .replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, "/:hex")
    .replace(/\/\d{4,}(?=\/|$)/g, "/:num");

  if (pathOnly.startsWith("/api/auth/poe/callback") && hasQuery) {
    route = `${route}?<REDACTED>`;
  }

  return {
    route: sanitizeText(route),
    cleanPath: sanitizeText(
      hasQuery ? `${pathOnly}?<QUERY_REDACTED>` : pathOnly
    ),
  };
}

function formatBytes(raw: string | undefined): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return "未知";
  }
  const mib = num / (1024 * 1024);
  return `${mib.toFixed(1)} MiB`;
}

function formatTimeIso(ms?: number): string | undefined {
  if (!ms || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19) + "Z";
}

function levelLabel(level: unknown): string {
  const n = typeof level === "number" ? level : Number(level);
  if (n >= 60) return "FATAL";
  if (n >= 50) return "ERROR";
  if (n >= 40) return "WARN";
  return "INFO";
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return sorted[idx];
}

function parseSystemdProps(raw: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx > 0) {
      map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  return map;
}

function collectRemoteLogs(host: string, days: number) {
  const remoteScript = [
    "echo '===SYSTEMCTL==='",
    "systemctl show poe2-planner.service -p ActiveState,SubState,NRestarts,ActiveEnterTimestamp,MemoryCurrent --no-pager",
    "echo '===JOURNAL_CAT==='",
    `journalctl -u poe2-planner.service --since "${days} days ago" --no-pager -o cat`,
    "echo '===JOURNAL_ERR==='",
    `journalctl -u poe2-planner.service --since "${days} days ago" --no-pager -p err..emerg -o short-iso`,
  ].join(" && ");

  const stdout = execFileSync("ssh", [host, remoteScript], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  const sysMarker = "===SYSTEMCTL===";
  const catMarker = "===JOURNAL_CAT===";
  const errMarker = "===JOURNAL_ERR===";

  const sysStart = stdout.indexOf(sysMarker);
  const catStart = stdout.indexOf(catMarker);
  const errStart = stdout.indexOf(errMarker);

  const sysBlock =
    sysStart >= 0 && catStart > sysStart
      ? stdout.slice(sysStart + sysMarker.length, catStart).trim()
      : "";
  const catBlock =
    catStart >= 0 && errStart > catStart
      ? stdout.slice(catStart + catMarker.length, errStart).trim()
      : "";
  const errBlock =
    errStart >= 0 ? stdout.slice(errStart + errMarker.length).trim() : "";

  return { sysBlock, catBlock, errBlock };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { sysBlock, catBlock, errBlock } = collectRemoteLogs(
    opts.host,
    opts.days
  );

  const sysProps = parseSystemdProps(sysBlock);
  const pending = new Map<string, PendingReq>();
  const routeMetrics = new Map<string, RouteMetric>();
  const errorRouteMap = new Map<
    string,
    { routeKey: string; statusCode: number; count: number; lastTime?: string }
  >();
  const appAlertMap = new Map<string, ErrorBucket>();
  const slowRequests: SlowRequest[] = [];

  const statusBuckets = {
    s2xx: 0,
    s3xx: 0,
    s4xx: 0,
    s5xx: 0,
    other: 0,
  };

  let totalCompleted = 0;
  let totalLogLines = 0;
  let startupEvents = 0;

  const lines = catBlock ? catBlock.split(/\r?\n/) : [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    totalLogLines += 1;

    if (!line.startsWith("{")) {
      // 仅收集有排查价值的非 JSON 文本行（如未捕获堆栈、OOM/tsx 报错）
      if (
        /(error|exception|failed|fatal|enoent|timeout|killed|unhandled|warning)/i.test(
          line
        )
      ) {
        const sig = sanitizeText(
          line
            .replace(/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\s*/, "")
            .slice(0, 220)
        );
        const existing = appAlertMap.get(sig);
        if (existing) {
          existing.count += 1;
        } else {
          appAlertMap.set(sig, {
            signature: sig,
            count: 1,
            sampleLevel: "STDERR",
          });
        }
      }
      continue;
    }

    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const pid = String(obj.pid ?? "0");
    const reqId = typeof obj.reqId === "string" ? obj.reqId : "";
    const msg = typeof obj.msg === "string" ? obj.msg : "";
    const level = typeof obj.level === "number" ? obj.level : 30;
    const timeMs = typeof obj.time === "number" ? obj.time : undefined;

    if (msg.includes("Server listening")) {
      startupEvents += 1;
    }

    if (msg === "incoming request" && obj.req && typeof obj.req === "object") {
      const req = obj.req as Record<string, unknown>;
      const method = String(req.method ?? "GET").toUpperCase();
      const rawUrl = String(req.url ?? "/");
      const { route, cleanPath } = normalizeRoute(rawUrl);
      if (reqId) {
        pending.set(`${pid}:${reqId}`, {
          method,
          route,
          rawPath: cleanPath,
          time: timeMs,
        });
      }
      continue;
    }

    if (msg === "request completed" && obj.res && typeof obj.res === "object") {
      const res = obj.res as Record<string, unknown>;
      const statusCode = Number(res.statusCode ?? 0);
      const responseTime = Number(obj.responseTime ?? 0);
      const keyId = `${pid}:${reqId}`;
      const matched = pending.get(keyId);
      if (matched) pending.delete(keyId);

      const routeKey = matched
        ? `${matched.method} ${matched.route}`
        : `UNKNOWN <reqId>`;

      totalCompleted += 1;
      if (statusCode >= 200 && statusCode < 300) statusBuckets.s2xx += 1;
      else if (statusCode >= 300 && statusCode < 400) statusBuckets.s3xx += 1;
      else if (statusCode >= 400 && statusCode < 500) statusBuckets.s4xx += 1;
      else if (statusCode >= 500) statusBuckets.s5xx += 1;
      else statusBuckets.other += 1;

      let metric = routeMetrics.get(routeKey);
      if (!metric) {
        metric = { key: routeKey, count: 0, err4xx: 0, err5xx: 0, times: [] };
        routeMetrics.set(routeKey, metric);
      }
      metric.count += 1;
      if (statusCode >= 400 && statusCode < 500) metric.err4xx += 1;
      if (statusCode >= 500) metric.err5xx += 1;
      if (Number.isFinite(responseTime)) {
        metric.times.push(responseTime);
      }

      if (statusCode >= 400) {
        const errKey = `${statusCode} ${routeKey}`;
        const existing = errorRouteMap.get(errKey);
        const tStr = formatTimeIso(timeMs);
        if (existing) {
          existing.count += 1;
          if (tStr) existing.lastTime = tStr;
        } else {
          errorRouteMap.set(errKey, {
            routeKey,
            statusCode,
            count: 1,
            lastTime: tStr,
          });
        }
      }

      if (Number.isFinite(responseTime) && responseTime >= 1000) {
        slowRequests.push({
          routeKey,
          statusCode,
          responseTime,
          time: formatTimeIso(timeMs),
        });
      }
      continue;
    }

    if (level >= 40) {
      const errObj =
        obj.err && typeof obj.err === "object"
          ? (obj.err as Record<string, unknown>)
          : undefined;
      const errDetail = errObj
        ? `${String(errObj.name ?? "Error")}: ${String(errObj.message ?? "")}`
        : "";
      const rawSig = [msg, errDetail].filter(Boolean).join(" | ") || "(empty)";
      const sig = sanitizeText(rawSig.slice(0, 240));
      const existing = appAlertMap.get(sig);
      const tStr = formatTimeIso(timeMs);
      if (existing) {
        existing.count += 1;
        if (tStr) existing.lastTime = tStr;
      } else {
        appAlertMap.set(sig, {
          signature: sig,
          count: 1,
          sampleLevel: levelLabel(level),
          lastTime: tStr,
        });
      }
    }
  }

  // 解析 systemd err..emerg 级别输出中的额外条目（若有）
  if (errBlock && !errBlock.includes("-- No entries --")) {
    for (const line of errBlock.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const sig = sanitizeText(
        trimmed
          .replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4}\s+\S+\s+/, "")
          .slice(0, 220)
      );
      if (!appAlertMap.has(sig)) {
        appAlertMap.set(sig, {
          signature: sig,
          count: 1,
          sampleLevel: "JOURNAL_ERR",
        });
      }
    }
  }

  const sortedRoutes = [...routeMetrics.values()].sort(
    (a, b) => b.count - a.count
  );
  const topErrorRoutes = [...errorRouteMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, opts.maxErrors);
  const topAppAlerts = [...appAlertMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, opts.maxErrors);
  const topSlow = [...slowRequests]
    .sort((a, b) => b.responseTime - a.responseTime)
    .slice(0, 15);

  const errTotal = statusBuckets.s4xx + statusBuckets.s5xx;
  const errRate =
    totalCompleted > 0 ? ((errTotal / totalCompleted) * 100).toFixed(2) : "0.00";
  const nowUtc = new Date().toISOString().replace("T", " ").slice(0, 19) + "Z";

  const outLines: string[] = [
    `# PoE2 配装模拟器 · 线上运行日志脱敏摘要（近 ${opts.days} 天）`,
    "",
    `> **生成时间**：\`${nowUtc}\` ｜ **目标主机**：\`${sanitizeText(opts.host)}\`（\`poe2-planner.service\`）  `,
    `> **隐私说明**：本文档已自动剔除 IP、邮箱、\`poe2_uid\`、Cookie、Token 与 OAuth 回调参数，专用于 NotebookLM 复盘与异常归因，请勿同步原始流水日志。`,
    "",
    "---",
    "",
    "## 一、服务运行概况",
    "",
    "| 指标 | 当前值 |",
    "| :--- | :--- |",
    `| 运行状态 | \`${sysProps.ActiveState ?? "unknown"} (${sysProps.SubState ?? "unknown"})\` |`,
    `| 最近启动时间 | \`${sanitizeText(sysProps.ActiveEnterTimestamp ?? "未知")}\` |`,
    `| systemd 自动重启计数 (\`NRestarts\`) | \`${sysProps.NRestarts ?? "0"}\` |`,
    `| 进程内存占用 | \`${formatBytes(sysProps.MemoryCurrent)}\` |`,
    `| 统计窗口原始日志行数 | \`${totalLogLines}\` 行 |`,
    `| 完整 HTTP 请求数 | \`${totalCompleted}\` 次 |`,
    `| 4xx / 5xx 错误率 | \`${errRate}%\`（\`4xx=${statusBuckets.s4xx}\`, \`5xx=${statusBuckets.s5xx}\`） |`,
    `| 慢请求数（\`>= 1000ms\`） | \`${slowRequests.length}\` 次 |`,
    `| 窗口内服务启动事件 | \`${startupEvents}\` 次 |`,
    "",
    "### HTTP 状态码分布",
    "",
    "| 类别 | 数量 | 占比 |",
    "| :--- | ---: | ---: |",
    `| 2xx 成功 | ${statusBuckets.s2xx} | ${totalCompleted ? ((statusBuckets.s2xx / totalCompleted) * 100).toFixed(1) : "0.0"}% |`,
    `| 3xx 重定向 | ${statusBuckets.s3xx} | ${totalCompleted ? ((statusBuckets.s3xx / totalCompleted) * 100).toFixed(1) : "0.0"}% |`,
    `| 4xx 客户端/参数错误 | ${statusBuckets.s4xx} | ${totalCompleted ? ((statusBuckets.s4xx / totalCompleted) * 100).toFixed(1) : "0.0"}% |`,
    `| 5xx 服务端异常 | ${statusBuckets.s5xx} | ${totalCompleted ? ((statusBuckets.s5xx / totalCompleted) * 100).toFixed(1) : "0.0"}% |`,
    "",
    "---",
    "",
    "## 二、接口调用量与延迟 Top 20",
    "",
    "| 路由 | 请求数 | 4xx | 5xx | 平均耗时 (ms) | P95 (ms) | 最大耗时 (ms) |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  if (sortedRoutes.length === 0) {
    outLines.push("| （当前统计窗口暂无已完成的 HTTP 请求记录） | 0 | 0 | 0 | - | - | - |");
  } else {
    for (const r of sortedRoutes.slice(0, 20)) {
      const sorted = [...r.times].sort((a, b) => a - b);
      const avg =
        sorted.length > 0
          ? sorted.reduce((acc, v) => acc + v, 0) / sorted.length
          : 0;
      const p95 = percentile(sorted, 95);
      const max = sorted.length > 0 ? sorted[sorted.length - 1] : 0;
      outLines.push(
        `| \`${r.key}\` | ${r.count} | ${r.err4xx} | ${r.err5xx} | ${avg.toFixed(1)} | ${p95.toFixed(1)} | ${max.toFixed(1)} |`
      );
    }
  }

  outLines.push(
    "",
    "### 慢请求记录（`>= 1000ms` Top 15）",
    ""
  );
  if (topSlow.length === 0) {
    outLines.push("- 当前统计窗口内无超过 `1000ms` 的慢请求。");
  } else {
    outLines.push("| 时间 (UTC) | 状态码 | 耗时 (ms) | 路由 |");
    outLines.push("| :--- | ---: | ---: | :--- |");
    for (const s of topSlow) {
      outLines.push(
        `| ${s.time ?? "-"} | ${s.statusCode} | ${s.responseTime.toFixed(1)} | \`${s.routeKey}\` |`
      );
    }
  }

  outLines.push(
    "",
    "---",
    "",
    `## 三、4xx / 5xx 错误路由去重汇总（Top ${opts.maxErrors}）`,
    ""
  );
  if (topErrorRoutes.length === 0) {
    outLines.push("- 当前统计窗口内未发现任何 HTTP `4xx` / `5xx` 异常请求。");
  } else {
    outLines.push("| 状态码 | 路由 | 次数 | 最近出现 (UTC) |");
    outLines.push("| ---: | :--- | ---: | :--- |");
    for (const e of topErrorRoutes) {
      outLines.push(
        `| ${e.statusCode} | \`${e.routeKey}\` | ${e.count} | ${e.lastTime ?? "-"} |`
      );
    }
  }

  outLines.push(
    "",
    "---",
    "",
    `## 四、应用告警与异常日志去重汇总（Top ${opts.maxErrors}）`,
    ""
  );
  if (topAppAlerts.length === 0) {
    outLines.push("- 当前统计窗口内未捕捉到 `WARN / ERROR / FATAL` 或未捕获异常日志。");
  } else {
    outLines.push("| 级别 | 次数 | 最近出现 (UTC) | 脱敏异常摘要 |");
    outLines.push("| :--- | ---: | :--- | :--- |");
    for (const a of topAppAlerts) {
      const escapedSig = a.signature.replace(/\|/g, "\\|");
      outLines.push(
        `| \`${a.sampleLevel}\` | ${a.count} | ${a.lastTime ?? "-"} | ${escapedSig} |`
      );
    }
  }

  outLines.push(
    "",
    "---",
    "",
    "## 五、自动诊断建议",
    ""
  );

  const notes: string[] = [];
  if (statusBuckets.s5xx > 0 || topAppAlerts.some((a) => a.sampleLevel !== "WARN")) {
    notes.push("- **存在服务端异常 (`5xx` / `ERROR`)**：建议优先结合三、四节的高频模板排查根因，并将修复过程追加到 `docs/CHANGELOG.md`。");
  }
  if (slowRequests.length > 0) {
    notes.push(
      `- **存在 ${slowRequests.length} 次慢请求（最高 ${topSlow[0].responseTime.toFixed(0)}ms）**：重点检查 \`${topSlow[0].routeKey}\` 是否涉及 Lua Worker 首次冷启动或复杂天赋/技能重算。`
    );
  }
  if (statusBuckets.s4xx > 0) {
    notes.push("- **存在 `4xx` 请求**：排查是否为外部扫描探测、分享/历史记录过期或客户端传参校验失败。");
  }
  if (notes.length === 0) {
    notes.push("- 当前统计窗口内服务运行平稳，未发现 `4xx/5xx` 错误、慢请求或应用层异常。");
  }
  outLines.push(...notes, "");

  const absOut = path.resolve(process.cwd(), opts.out);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  const finalContent = sanitizeText(outLines.join("\n"));
  fs.writeFileSync(absOut, finalContent, "utf8");
  console.log(
    `Ops digest exported to ${absOut} (${Buffer.byteLength(finalContent, "utf8")} bytes, ${totalCompleted} HTTP requests, ${topAppAlerts.length} alert groups).`
  );
}

main();
