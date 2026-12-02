import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  convertPobToBuildFile,
  decodePobCodeToXml,
  encodePobXmlToCode
} from '@poe2-planner/build-converter';
import {
  loadDictionaries,
  parseZhTwItem,
  searchTerms,
  type SearchableTerm
} from '@poe2-planner/i18n-bridge';
import { PobWorkerPool } from '@poe2-planner/pob-worker';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DICT_DIR = join(ROOT, 'data', 'dictionaries');
const SAMPLES_DIR = join(ROOT, 'data', 'samples');
const FIXTURE_XML_PATH = join(
  ROOT,
  'vendor',
  'poe2-build-forge',
  'packages',
  'core',
  'tests',
  'fixtures',
  'pob-L39C--IgzGad.xml'
);

async function main() {
  console.log('=== Milestone 1 端到端验收测试开始 ===\n');

  // ------------------------------------------------------------------
  // 1. 简搜繁 + 别名搜索测试
  // ------------------------------------------------------------------
  console.log('[1/4] 测试简搜繁与黑话别名检索...');
  const dictIndex = await loadDictionaries(DICT_DIR);

  const searchable: SearchableTerm[] = [
    ...dictIndex.bundle.stats.map((s) => ({
      labelZhTw: s.matchers?.[0]?.string ?? '',
      labelEn: s.ref,
      extra: s.id ?? ''
    })),
    ...dictIndex.bundle.items
      .filter((i) => i.name && i.refName)
      .map((i) => ({
        labelZhTw: i.name,
        labelEn: i.refName,
        extra: i.namespace
      }))
  ];

  const queries = ['闪电伤害', '暴击', '暗金', '精魂'];
  for (const q of queries) {
    const hits = searchTerms(q, searchable, 3);
    assert.ok(hits.length > 0, `简搜繁 "${q}" 未命中任何词条`);
    console.log(
      `  ✓ 查询 "${q}" 命中样例:`,
      hits.map((h) => `${h.labelZhTw} (${h.labelEn})`).join(' | ')
    );
  }

  // ------------------------------------------------------------------
  // 2. 国际服繁中 Ctrl+C 剪贴板装备解析测试
  // ------------------------------------------------------------------
  console.log('\n[2/4] 测试国际服繁中剪贴板装备解析...');

  const sampleWandZhTw = `物品種類: 法杖
稀有度: 稀有
風暴之觸
調和法杖
--------
品質: +20% (augmented)
--------
需求:
等級: 65
智慧: 120
--------
物品等級: 80
--------
增加 85% 法術傷害
增加 24% 施法速度
增加 45% 暴擊率`;

  const parsedWand = parseZhTwItem(sampleWandZhTw, dictIndex);
  assert.equal(parsedWand.rarity, 'RARE');
  assert.equal(parsedWand.baseNameEn, 'Attuned Wand');
  assert.equal(parsedWand.parsedMods.length, 3);
  assert.equal(parsedWand.unparsedLines.length, 0);
  console.log('  ✓ 稀有法杖解析成功:\n' + parsedWand.englishItemText.replace(/^/gm, '    '));

  const sampleRingZhTw = `物品種類: 戒指
稀有度: 稀有
血怒指環
紫晶戒指
--------
物品等級: 82
--------
+13% 混沌抗性 (implicit)
--------
+180 最大生命
+42% 火焰抗性
虛構的測試詞綴 +999`;

  const parsedRing = parseZhTwItem(sampleRingZhTw, dictIndex);
  assert.equal(parsedRing.rarity, 'RARE');
  assert.equal(parsedRing.baseNameEn, 'Amethyst Ring');
  assert.equal(parsedRing.parsedMods.length, 3);
  assert.deepEqual(parsedRing.unparsedLines, ['虛構的測試詞綴 +999']);
  console.log('  ✓ 稀有戒指解析成功（含未知词缀安全降级）:');
  console.log('    解析英文:\n' + parsedRing.englishItemText.replace(/^/gm, '      '));
  console.log('    未识别告警行:', parsedRing.unparsedLines);

  const sampleUniqueZhTw = `物品種類: 法杖
稀有度: 傳奇
艾多尼亞的自負
虹吸法杖
--------
物品等級: 75
--------
增加 50% 法術傷害`;

  const parsedUnique = parseZhTwItem(sampleUniqueZhTw, dictIndex);
  assert.equal(parsedUnique.rarity, 'UNIQUE');
  assert.equal(parsedUnique.parsedMods.length, 1);
  console.log(`  ✓ 传奇装备识别: ${parsedUnique.nameZhTw} -> ${parsedUnique.englishItemText.split('\n')[1]}`);

  const sampleAdvancedWandZhTw = `物品種類: 法杖
稀有度: 稀有
毀滅 風喚
單挑法杖
--------
品質: +20% (augmented)
--------
需求: 等級 65, 114 智慧
--------
插槽: S 
--------
物品等級: 80
--------
+1全部法術技能等級 (rune)
--------
賦予技能: 等級 18 拋法者
--------
{ 前綴 "純藍的"(階層：1) — 魔力 }
+156(150-164)最大魔力
{ 已褻瀆 前綴 "阿姆那姆的"(階層：1) — 傷害,元素,火焰,冰冷,閃電 }
增加84(74-89)%元素傷害
{ 已工藝 前綴 "魔咒師的"(階層：3) — 傷害,法術 }
增加87(75-89)%法術傷害
{ 後綴 "霧淞之"(階層：2) — 元素,冰冷,法術,寶石 }
+4全部冰冷法術技能等級
{ 後綴 "勇氣之"(階層：3) — 生命 }
每個被擊殺的敵人，獲得48(41-53)生命
{ 後綴 "吞噬之"(階層：2) — 魔力 }
每個被擊殺的敵人，獲得33(28-35)魔力`;

  const parsedAdvancedWand = parseZhTwItem(sampleAdvancedWandZhTw, dictIndex);
  assert.equal(parsedAdvancedWand.rarity, 'RARE');
  assert.equal(parsedAdvancedWand.baseNameEn, 'Dueling Wand');
  assert.equal(parsedAdvancedWand.parsedMods.length, 8);
  assert.deepEqual(parsedAdvancedWand.unparsedLines, []);
  const advText = parsedAdvancedWand.englishItemText;
  for (const expectedLine of [
    'Implicits: 2',
    '{rune}+1 to Level of all Spell Skills',
    'Grants Skill: Level 18 Spellslinger',
    '+156 to maximum Mana',
    '{desecrated}84% increased Elemental Damage',
    '{crafted}87% increased Spell Damage',
    '+4 to Level of all Cold Spell Skills',
    'Gain 48 Life per enemy killed',
    'Gain 33 Mana per enemy killed'
  ]) {
    assert.ok(
      advText.includes(expectedLine),
      `高级词缀法杖缺少预期英文行: ${expectedLine}\n实际输出:\n${advText}`
    );
  }
  console.log('  ✓ Ctrl+Alt+C 繁中高级词缀法杖解析成功:\n' + advText.replace(/^/gm, '    '));

  const sampleSimpleCnRing = `物品种类: 戒指
稀有度: 稀有
测试之戒
紫晶戒指
--------
物品等级: 80
--------
{ 前缀 "强健的"(阶级：1) — 生命 }
+120(100-129)最大生命
{ 后缀 "耐火之"(阶级：2) — 火焰,抗性 }
+35(30-35)%火焰抗性`;

  const parsedCnRing = parseZhTwItem(sampleSimpleCnRing, dictIndex);
  assert.equal(parsedCnRing.rarity, 'RARE');
  assert.equal(parsedCnRing.baseNameEn, 'Amethyst Ring');
  assert.equal(parsedCnRing.parsedMods.length, 2);
  assert.deepEqual(parsedCnRing.unparsedLines, []);
  console.log('  ✓ 简中高级词缀戒指兜底解析成功');

  // ------------------------------------------------------------------
  // 3. PoB2 Headless 实时 DPS / EHP 计算与穿戴繁中装备对比测试
  // ------------------------------------------------------------------
  console.log('\n[3/4] 测试 PoB2 Headless LuaJIT 实时计算...');
  const fixtureXml = await readFile(FIXTURE_XML_PATH, 'utf8');
  // Blood Mage fixture 默认 mainSocketGroup="9" 为非伤害辅助技能组，切换为第 5 组主力技能 Spark
  const evalXml = fixtureXml.replace('mainSocketGroup="9"', 'mainSocketGroup="5"');
  const pool = new PobWorkerPool();

  try {
    const pingOk = await pool.ping();
    assert.equal(pingOk, true, 'PoB2 Worker ping 失败');
    console.log('  ✓ PoB2 Headless Worker ping 成功');

    const baseCalc = await pool.evaluateXml(evalXml);
    assert.equal(baseCalc.ok, true, `基础构筑计算失败: ${baseCalc.error}`);
    assert.ok(baseCalc.defence.life > 0, `Life 应大于 0，实际: ${baseCalc.defence.life}`);
    assert.ok(
      baseCalc.offence.combinedDps > 0 || baseCalc.offence.totalDps > 0,
      '构筑 DPS 应大于 0'
    );
    console.log(
      `  ✓ 基准构筑 [${baseCalc.buildInfo.className} / ${baseCalc.buildInfo.ascendancyName} Lv.${baseCalc.buildInfo.level} | 主技能: ${baseCalc.buildInfo.mainSkillName}]`
    );
    console.log(
      `    TotalDPS=${baseCalc.offence.totalDps.toFixed(1)}, CombinedDPS=${baseCalc.offence.combinedDps.toFixed(1)}, Life=${baseCalc.defence.life}, FireRes=${baseCalc.defence.fireRes}%, ChaosRes=${baseCalc.defence.chaosRes}%, EHP=${baseCalc.defence.effectiveHitPool.toFixed(0)} (耗时 ${baseCalc.durationMs}ms)`
    );

    // 穿上从国际服繁中剪贴板解析出来的稀有戒指（+180 最大生命, +42% 火抗, +13% 混抗）
    const ringEquippedCalc = await pool.evaluateXml(evalXml, {
      slotName: 'Ring 2',
      rawText: parsedRing.englishItemText
    });
    assert.equal(ringEquippedCalc.ok, true, `穿戴繁中戒指重算失败: ${ringEquippedCalc.error}`);
    console.log(
      `  ✓ 换上繁中解析稀有戒指 (Ring 2) 后重算 (耗时 ${ringEquippedCalc.durationMs}ms):`
    );
    console.log(
      `    Life: ${baseCalc.defence.life} -> ${ringEquippedCalc.defence.life}, FireRes: ${baseCalc.defence.fireRes}% -> ${ringEquippedCalc.defence.fireRes}%, ChaosRes: ${baseCalc.defence.chaosRes}% -> ${ringEquippedCalc.defence.chaosRes}%`
    );
    assert.notEqual(
      ringEquippedCalc.defence.life,
      baseCalc.defence.life,
      '换装后 Life 应发生真实变化'
    );

    // 换上从国际服繁中剪贴板解析出来的稀有法杖 (Weapon 1)，验证 DPS 变化
    const wandEquippedCalc = await pool.evaluateXml(evalXml, {
      slotName: 'Weapon 1',
      rawText: parsedWand.englishItemText
    });
    assert.equal(wandEquippedCalc.ok, true, `穿戴繁中法杖重算失败: ${wandEquippedCalc.error}`);
    console.log(
      `  ✓ 换上繁中解析稀有法杖 (Weapon 1) 后重算 (耗时 ${wandEquippedCalc.durationMs}ms):`
    );
    console.log(
      `    TotalDPS: ${baseCalc.offence.totalDps.toFixed(1)} -> ${wandEquippedCalc.offence.totalDps.toFixed(1)}, CombinedDPS: ${baseCalc.offence.combinedDps.toFixed(1)} -> ${wandEquippedCalc.offence.combinedDps.toFixed(1)}`
    );
    assert.notEqual(
      wandEquippedCalc.offence.totalDps,
      baseCalc.offence.totalDps,
      '换装后 TotalDPS 应发生真实变化'
    );

    // 换上 Ctrl+Alt+C 高级词缀单挑法杖 (Weapon 1)，验证技能赋能与 DPS 真实变化（Blood Mage 基准构筑 Mana=0）
    const advWandCalc = await pool.mutateAndEvaluate(evalXml, {
      equipItem: {
        slotName: 'Weapon 1',
        rawText: parsedAdvancedWand.englishItemText
      }
    });
    assert.equal(advWandCalc.ok, true, `穿戴高级词缀法杖重算失败: ${advWandCalc.error}`);
    console.log(
      `  ✓ 换上 Ctrl+Alt+C 繁中单挑法杖 (Weapon 1) 后重算 (耗时 ${advWandCalc.durationMs}ms):`
    );
    console.log(
      `    TotalDPS: ${baseCalc.offence.totalDps.toFixed(1)} -> ${advWandCalc.offence.totalDps.toFixed(1)}, CombinedDPS: ${baseCalc.offence.combinedDps.toFixed(1)} -> ${advWandCalc.offence.combinedDps.toFixed(1)}`
    );
    assert.notEqual(
      advWandCalc.offence.totalDps,
      baseCalc.offence.totalDps,
      '换装高级词缀法杖后 TotalDPS 应发生真实变化'
    );
    assert.notEqual(
      advWandCalc.offence.totalDps,
      wandEquippedCalc.offence.totalDps,
      '换装高级词缀法杖后的 TotalDPS 应区别于上一把测试法杖'
    );
    const equippedWeapon1 = advWandCalc.state?.items.find((i) => i.slotName === 'Weapon 1');
    assert.equal(equippedWeapon1?.baseName, 'Dueling Wand', 'Weapon 1 应成功穿戴 Dueling Wand');
    for (const expectedRawLine of [
      'Grants Skill: Level 18 Spellslinger',
      '{desecrated}84% increased Elemental Damage',
      '{crafted}87% increased Spell Damage',
      'Level of all Cold Spell Skills'
    ]) {
      assert.ok(
        equippedWeapon1?.raw.includes(expectedRawLine),
        `PoB2 Weapon 1 raw 缺失词缀: ${expectedRawLine}\n实际 raw:\n${equippedWeapon1?.raw}`
      );
    }
  } finally {
    await pool.close();
  }

  // ------------------------------------------------------------------
  // 4. 三格式 BD 导出与 Ajv Schema 校验
  // ------------------------------------------------------------------
  console.log('\n[4/4] 测试三格式 BD 导出 (.build / .xml / PoB2 分享码) 与 Schema 校验...');
  await mkdir(SAMPLES_DIR, { recursive: true });

  const pobCode = encodePobXmlToCode(fixtureXml);
  const decodedXml = decodePobCodeToXml(pobCode);
  assert.equal(decodedXml, fixtureXml, 'PoB2 分享码往返编解码不一致');
  console.log(`  ✓ PoB2 分享码编解码往返一致 (长度 ${pobCode.length} 字符)`);

  const buildConv = convertPobToBuildFile(pobCode);
  assert.equal(
    buildConv.validation.valid,
    true,
    `游戏原生 .build Schema 校验失败: ${JSON.stringify(buildConv.validation.errors)}`
  );
  console.log(
    `  ✓ 导出游戏原生 .build 成功 [${buildConv.filename}]，Ajv Schema 校验通过 (节点数: ${buildConv.build.passives?.length ?? 0}, 技能数: ${buildConv.build.skills?.length ?? 0}, 映射告警: ${buildConv.warnings.length})`
  );

  await Promise.all([
    writeFile(join(SAMPLES_DIR, 'sample.xml'), fixtureXml, 'utf8'),
    writeFile(join(SAMPLES_DIR, 'sample.pobcode.txt'), pobCode, 'utf8'),
    writeFile(join(SAMPLES_DIR, 'sample.build'), buildConv.content, 'utf8')
  ]);
  console.log(`  ✓ 三格式样例已写入 ${SAMPLES_DIR}`);
  console.log('\n=== Milestone 1 全部验收项通过！ ===');
}

main().catch((err) => {
  console.error('\n[M1 验收失败]', err);
  process.exit(1);
});
