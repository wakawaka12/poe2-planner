import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDictionaries, translateNameEnToZhTw } from '@poe2-planner/i18n-bridge';
import type { CalcResult } from '@poe2-planner/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

async function main() {
  const dict = await loadDictionaries(join(ROOT, 'data', 'dictionaries'));

  // 1. 全量 Bases & Uniques 覆盖率
  const basesDir = join(ROOT, 'vendor/PathOfBuilding-PoE2/src/Data/Bases');
  let baseTotal = 0;
  let baseHit = 0;
  const baseMiss: string[] = [];
  for (const f of readdirSync(basesDir).filter((x) => x.endsWith('.lua'))) {
    const txt = readFileSync(join(basesDir, f), 'utf8');
    const blocks = txt.split(/itemBases\["([^"]+)"\]\s*=\s*\{/);
    for (let i = 1; i < blocks.length; i += 2) {
      const rawKey = blocks[i];
      const body = blocks[i + 1] ?? '';
      const head = body.slice(0, body.indexOf('\n}') + 2 || 500);
      const nameMatch = head.match(/\bname\s*=\s*"([^"]+)"/);
      const baseName = nameMatch ? nameMatch[1] : rawKey;
      baseTotal++;
      if (translateNameEnToZhTw(baseName, dict) !== baseName) baseHit++;
      else baseMiss.push(`${f}:${baseName}`);
    }
  }

  const uniqDir = join(ROOT, 'vendor/PathOfBuilding-PoE2/src/Data/Uniques');
  let uniqTotal = 0;
  let uniqHit = 0;
  const uniqMiss: string[] = [];
  for (const f of readdirSync(uniqDir).filter((x) => x.endsWith('.lua'))) {
    const txt = readFileSync(join(uniqDir, f), 'utf8');
    for (const m of txt.matchAll(/\[\[\s*\r?\n([^\r\n]+)\r?\n([^\r\n]+)/g)) {
      uniqTotal++;
      const name = m[1].trim();
      if (translateNameEnToZhTw(name, dict) !== name) uniqHit++;
      else uniqMiss.push(`${f}:${name}`);
    }
  }

  console.log(`PoB2 Bases: ${baseHit}/${baseTotal} (${((baseHit / baseTotal) * 100).toFixed(1)}%) miss=${baseMiss.length}`);
  if (baseMiss.length > 0) console.log('  Base misses:', baseMiss);
  console.log(`PoB2 Uniques: ${uniqHit}/${uniqTotal} (${((uniqHit / uniqTotal) * 100).toFixed(1)}%) miss=${uniqMiss.length}`);

  // 2. 等待 BFF 就绪并测试 /api/blank -> /api/sample 切换自愈
  let ready = false;
  for (let i = 0; i < 20; i++) {
    try {
      const h = (await fetch('http://127.0.0.1:3100/api/health').then((r) => r.json())) as { ok?: boolean };
      if (h.ok) {
        ready = true;
        break;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!ready) {
    throw new Error('BFF 未在预期时间内就绪');
  }

  const blankRes = (await fetch('http://127.0.0.1:3100/api/blank').then((r) => r.json())) as CalcResult;
  const sampleRes = (await fetch('http://127.0.0.1:3100/api/sample').then((r) => r.json())) as CalcResult;
  console.log(`/api/blank ok=${blankRes.ok}, /api/sample ok=${sampleRes.ok}, err=${sampleRes.error ?? 'none'}`);
  if (!sampleRes.ok || !sampleRes.state) {
    throw new Error(`Sample failed: ${sampleRes.error}`);
  }

  // 3. 统计装备与珠宝实测汉化结果
  let modTotal = 0;
  let modHit = 0;
  const modMiss: string[] = [];
  let runeTotal = 0;
  let runeHit = 0;

  for (const item of sampleRes.state.items.filter((i) => i.id > 0)) {
    for (const r of item.runes ?? []) {
      runeTotal++;
      if (r.zhTw && r.zhTw !== r.en) runeHit++;
    }
    for (const m of item.mods ?? []) {
      modTotal++;
      if (m.translated) modHit++;
      else modMiss.push(`[${item.slotName}] ${m.en}`);
    }
    console.log(
      `ITEM ${item.slotName}: rarity=${item.rarity} name=${item.name}(${item.nameZhTw ?? '-'}) base=${item.baseName}(${item.baseNameZhTw ?? '-'}) runes=${item.runes?.length ?? 0} mods=${item.mods?.length ?? 0}`
    );
  }

  for (const j of sampleRes.state.jewels ?? []) {
    for (const m of j.mods ?? []) {
      modTotal++;
      if (m.translated) modHit++;
      else modMiss.push(`[Jewel #${j.nodeId}] ${m.en}`);
    }
    console.log(
      `JEWEL #${j.nodeId}: rarity=${j.rarity} name=${j.name}(${j.nameZhTw ?? '-'}) base=${j.baseName}(${j.baseNameZhTw ?? '-'}) mods=${j.mods.length}`
    );
  }

  console.log(`Runes translated: ${runeHit}/${runeTotal}`);
  console.log(`All mods translated: ${modHit}/${modTotal} (${((modHit / modTotal) * 100).toFixed(1)}%)`);
  if (modMiss.length > 0) console.log('  Mod misses:', modMiss);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
