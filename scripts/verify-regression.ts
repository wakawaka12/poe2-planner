import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertBuildFileToPobXml } from '../packages/build-converter/src/index.js';
import { PobWorkerPool } from '../packages/pob-worker/src/index.js';
import { ShareService } from '../apps/server/src/shareService.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..');

interface RawNode {
  skill?: number;
  name?: string;
  stringId?: string;
  isKeystone?: boolean;
  isJewelSocket?: boolean;
  isBlighted?: boolean;
  isProxy?: boolean;
  isOnlyImage?: boolean;
  ascendancyName?: string;
  group?: number;
  orbit?: number;
  orbitIndex?: number;
  classesStart?: string[];
  connections?: Array<{ id: number }>;
}

function loadTree() {
  const treePath = path.join(REPO_ROOT, 'data/assets/tree-1_0.json');
  const raw = JSON.parse(fs.readFileSync(treePath, 'utf8')) as {
    constants: { orbitRadii: number[]; orbitAnglesByOrbit: number[][] };
    groups:
      | Array<{ x: number; y: number; isProxy?: boolean } | null>
      | Record<string, { x: number; y: number; isProxy?: boolean }>;
    nodes: Record<string, RawNode>;
  };

  const isGroupsArray = Array.isArray(raw.groups);
  const coords = new Map<number, { x: number; y: number }>();
  const adj = new Map<number, number[]>();
  const keystones: Array<{ id: number; name: string; stringId: string; x: number; y: number }> = [];
  const sockets: Array<{ id: number; stringId: string; x: number; y: number }> = [];
  let witchStartId = 0;

  for (const [idStr, n] of Object.entries(raw.nodes)) {
    const id = Number(idStr);
    if (!Number.isFinite(id)) continue;
    if (n.classesStart?.includes('Witch')) witchStartId = id;
    const grp =
      n.group !== undefined
        ? isGroupsArray
          ? (raw.groups as Array<{ x: number; y: number; isProxy?: boolean } | null>)[n.group - 1]
          : (raw.groups as Record<string, { x: number; y: number; isProxy?: boolean }>)[String(n.group)]
        : undefined;
    if (grp && !n.isBlighted && !n.isProxy && !grp.isProxy && !n.isOnlyImage) {
      const r = raw.constants.orbitRadii[n.orbit ?? 0] ?? 0;
      const a = raw.constants.orbitAnglesByOrbit[n.orbit ?? 0]?.[n.orbitIndex ?? 0] ?? 0;
      const x = grp.x + r * Math.sin(a);
      const y = grp.y - r * Math.cos(a);
      coords.set(id, { x, y });
      if (n.isKeystone && n.name && n.stringId && !n.ascendancyName) {
        keystones.push({ id, name: n.name, stringId: n.stringId, x, y });
      }
      if (n.isJewelSocket && n.stringId && !n.ascendancyName) {
        sockets.push({ id, stringId: n.stringId, x, y });
      }
    }
    for (const c of n.connections ?? []) {
      if (typeof c?.id === 'number' && c.id !== id) {
        const listA = adj.get(id) ?? [];
        if (!listA.includes(c.id)) listA.push(c.id);
        adj.set(id, listA);
        const listB = adj.get(c.id) ?? [];
        if (!listB.includes(id)) listB.push(id);
        adj.set(c.id, listB);
      }
    }
  }

  const prev = new Map<number, number | null>([[witchStartId, null]]);
  const queue = [witchStartId];
  let nearestSocket = 0;
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    const curNode = raw.nodes[String(cur)];
    if (cur !== witchStartId && curNode?.isJewelSocket && curNode.stringId) {
      nearestSocket = cur;
      break;
    }
    for (const nb of adj.get(cur) ?? []) {
      const nbNode = raw.nodes[String(nb)];
      if (prev.has(nb) || !nbNode?.stringId || nbNode.ascendancyName) continue;
      prev.set(nb, cur);
      queue.push(nb);
    }
  }
  const pathToSocket: number[] = [];
  for (let c: number | null | undefined = nearestSocket; c && c !== witchStartId; c = prev.get(c)) {
    pathToSocket.push(c);
  }
  pathToSocket.reverse();

  return { raw, coords, adj, keystones, sockets, witchStartId, nearestSocket, pathToSocket };
}

const BLANK_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" characterLevelAutoMode="false" mainSocketGroup="1" viewMode="TREE"/>
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="1" classInternalId="1" ascendClassId="0" nodes="54447"/>
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" label="" mainActiveSkill="1">
        <Gem nameSpec="Spark" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" label="" mainActiveSkill="1">
        <Gem nameSpec="Lightning Arrow" level="20" quality="0" enabled="true"/>
        <Gem nameSpec="Rapid Attacks I" level="1" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" label="" mainActiveSkill="1">
        <Gem nameSpec="Shockwave Totem" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <ItemSet id="1"/>
  </Items>
</PathOfBuilding2>`;

async function main() {
  const tree = loadTree();
  assert(tree.nearestSocket > 0 && tree.pathToSocket.length > 0, '应该找到女巫起点附近的珠宝孔路径');
  const pathSet = new Set([tree.witchStartId, ...tree.pathToSocket]);

  const pool = new PobWorkerPool();
  await pool.start();

  try {
    // 1a. From Nothing 隔空孤岛天赋 + disconnectedAllowedNodes
    let chosenKs: (typeof tree.keystones)[number] | undefined;
    let ksIslands: number[] = [];
    for (const ks of tree.keystones) {
      const hits: number[] = [];
      for (const [id, coord] of tree.coords.entries()) {
        if (id === ks.id || pathSet.has(id)) continue;
        const n = tree.raw.nodes[String(id)];
        if (!n?.stringId || n.isJewelSocket || n.ascendancyName || n.classesStart?.length) continue;
        const d2 = (coord.x - ks.x) ** 2 + (coord.y - ks.y) ** 2;
        if (d2 <= (1000 * 0.84) ** 2) {
          const neighbors = tree.adj.get(id) ?? [];
          if (neighbors.every((nb) => !pathSet.has(nb))) {
            hits.push(id);
          }
        }
      }
      if (hits.length >= 2) {
        chosenKs = ks;
        ksIslands = hits.slice(0, 2);
        break;
      }
    }
    assert(chosenKs && ksIslands.length === 2, '应该在核心天赋附近找到 2 个孤岛节点用于测试 From Nothing');

    const buildJsonFromNothing = JSON.stringify({
      name: 'Test From Nothing Island',
      class: 'Witch',
      passives: [...tree.pathToSocket, ...ksIslands].map((id) => ({
        id: tree.raw.nodes[String(id)].stringId
      }))
    });

    const convFn = convertBuildFileToPobXml(buildJsonFromNothing);
    assert(convFn.xml.includes('From Nothing'), 'XML 应自动补插 From Nothing 珠宝');
    const inspectFn = await pool.inspectXml(convFn.xml);
    assert.equal(inspectFn.ok, true, 'From Nothing inspectXml 应成功');
    for (const isoId of ksIslands) {
      assert(inspectFn.state?.tree.nodes.includes(isoId), `From Nothing 孤岛节点 ${isoId} 不应被裁剪`);
      assert(inspectFn.state?.tree.disconnectedAllowedNodes?.includes(isoId), `应放行孤岛节点 ${isoId}`);
    }
    console.log(`[PASS 1a] From Nothing(${chosenKs.name}) 保留 ${ksIslands.join(',')}`);

    // 1b. Controlled Metamorphosis 环内孤岛天赋
    const sockCoord = tree.coords.get(tree.nearestSocket)!;
    const metaRingMinSq = (1400 * 0.84) ** 2;
    const metaRingMaxSq = (1700 * 0.84) ** 2;
    const metaIslands: number[] = [];
    for (const [id, coord] of tree.coords.entries()) {
      if (id === tree.nearestSocket || pathSet.has(id)) continue;
      const n = tree.raw.nodes[String(id)];
      if (!n?.stringId || n.isJewelSocket || n.ascendancyName || n.classesStart?.length) continue;
      const d2 = (coord.x - sockCoord.x) ** 2 + (coord.y - sockCoord.y) ** 2;
      if (d2 >= metaRingMinSq && d2 <= metaRingMaxSq) {
        const neighbors = tree.adj.get(id) ?? [];
        if (neighbors.every((nb) => !pathSet.has(nb))) {
          const nearKeystone = tree.keystones.some(
            (k) => (coord.x - k.x) ** 2 + (coord.y - k.y) ** 2 <= (1000 * 0.84) ** 2
          );
          if (!nearKeystone) {
            metaIslands.push(id);
            if (metaIslands.length >= 2) break;
          }
        }
      }
    }
    assert(metaIslands.length === 2, '应该在 Large Ring 找到 2 个孤岛节点');

    const buildJsonMeta = JSON.stringify({
      name: 'Test Controlled Metamorphosis',
      class: 'Witch',
      passives: [...tree.pathToSocket, ...metaIslands].map((id) => ({
        id: tree.raw.nodes[String(id)].stringId
      }))
    });
    const convMeta = convertBuildFileToPobXml(buildJsonMeta);
    assert(convMeta.xml.includes('Controlled Metamorphosis'), 'XML 应自动补插 Controlled Metamorphosis');
    const inspectMeta = await pool.inspectXml(convMeta.xml);
    assert.equal(inspectMeta.ok, true);
    for (const isoId of metaIslands) {
      assert(inspectMeta.state?.tree.nodes.includes(isoId), `孤岛节点 ${isoId} 不应被裁剪`);
    }
    console.log(`[PASS 1b] Controlled Metamorphosis 保留 ${metaIslands.join(',')}`);

    // 2. 辅助宝石阶级区分 (Tier 1~5 / gemFamily / 切换)
    const catalog = await pool.getGemCatalog();
    assert.equal(catalog['Pierce I']?.tier, 1);
    assert.equal(catalog['Pierce II']?.tier, 3);
    assert.equal(catalog['Pierce III']?.tier, 5);
    assert.equal(catalog['Rapid Attacks I']?.tier, 1);
    assert.equal(catalog['Rapid Attacks II']?.tier, 4);

    const baseAtk = await pool.mutateAndEvaluate(BLANK_XML, {
      equipItem: {
        slotName: 'Weapon 1',
        rawText: ['Rarity: RARE', 'Test Bow', 'Shortbow', 'Adds 30 to 60 Physical Damage'].join('\n')
      },
      mainSocketGroup: 2
    });
    assert.equal(baseAtk.ok, true);
    const dpsI = baseAtk.offence.combinedDps;
    const switched = await pool.mutateAndEvaluate(baseAtk.xml!, {
      updateGem: { groupIndex: 2, gemIndex: 2, nameSpec: 'Rapid Attacks II', level: 1 }
    });
    assert.equal(switched.ok, true);
    assert(switched.offence.combinedDps !== dpsI, 'Rapid Attacks I -> II DPS 应变化');
    console.log(`[PASS 2] 辅助宝石阶级区分与切换 Rapid Attacks I(${dpsI.toFixed(1)}) -> II(${switched.offence.combinedDps.toFixed(1)})`);

    // 3. 技能宝石与装备 + 符文联动
    const spellWithWand = await pool.mutateAndEvaluate(BLANK_XML, {
      equipItem: {
        slotName: 'Weapon 1',
        rawText: ['Rarity: RARE', 'Caster Wand', 'Attuned Wand', 'Sockets: S S', '+4 to Level of all Spell Skills'].join('\n')
      },
      mainSocketGroup: 1
    });
    assert.equal(spellWithWand.state!.skills[0].gems[0].effectiveLevel, 24);
    assert.equal(spellWithWand.state!.skills[0].gems[0].levelBonus, 4);

    const totemBase = await pool.mutateAndEvaluate(BLANK_XML, {
      equipItem: {
        slotName: 'Weapon 1',
        rawText: ['Rarity: RARE', 'Totem Club', 'Wooden Club', 'Sockets: S S', 'Adds 20 to 40 Physical Damage'].join('\n')
      },
      mainSocketGroup: 3
    });
    const totemBefore = totemBase.state!.skills[2].gems[0].effectiveLevel!;
    const totemWithRune = await pool.mutateAndEvaluate(totemBase.xml!, {
      updateItemRunes: {
        slotName: 'Weapon 1',
        socketCount: 2,
        runes: ["Jiquani's Soul Core of Automation", 'None']
      },
      mainSocketGroup: 3
    });
    assert.equal(totemWithRune.state!.skills[2].gems[0].effectiveLevel, totemBefore + 1);
    console.log(`[PASS 3] 装备 +4 法术与魂核 +1 图腾联动校验通过`);

    // 4. M1 五维一击线与体检字段校验
    const sampleXmlPath = join(
      REPO_ROOT,
      'vendor',
      'poe2-build-forge',
      'packages',
      'core',
      'tests',
      'fixtures',
      'pob-L39C--IgzGad.xml'
    );
    const sampleXml = fs.readFileSync(sampleXmlPath, 'utf8').replace('mainSocketGroup="9"', 'mainSocketGroup="5"');
    const sampleCalc = await pool.inspectXml(sampleXml);
    assert.equal(sampleCalc.ok, true);
    assert((sampleCalc.defence.physicalMaxHit ?? 0) > 0, 'physicalMaxHit 应 > 0');
    assert((sampleCalc.defence.fireMaxHit ?? 0) > 0, 'fireMaxHit 应 > 0');
    assert((sampleCalc.defence.coldMaxHit ?? 0) > 0, 'coldMaxHit 应 > 0');
    assert((sampleCalc.defence.lightningMaxHit ?? 0) > 0, 'lightningMaxHit 应 > 0');
    assert((sampleCalc.defence.chaosMaxHit ?? 0) !== 0, 'chaosMaxHit 不应为 0');
    assert((sampleCalc.defence.str ?? 0) >= 0 && (sampleCalc.defence.int ?? 0) > 0, '属性应正常导出');
    assert(sampleCalc.defence.manaRegen !== undefined, 'manaRegen 应存在');
    console.log(
      `[PASS 4] M1 五维一击线(Phys=${Math.round(sampleCalc.defence.physicalMaxHit!)}, Fire=${Math.round(sampleCalc.defence.fireMaxHit!)}, Chaos=${sampleCalc.defence.chaosMaxHit}) 与属性/回蓝体检字段正常`
    );

    // 5. M1 短链存储服务校验
    const tmpSharesDir = await mkdtemp(join(tmpdir(), 'poe2-shares-test-'));
    try {
      const shares = new ShareService(REPO_ROOT, { sharesDir: tmpSharesDir });
      const meta1 = await shares.create({ title: '测试电球血法', xml: sampleXml, calc: sampleCalc });
      assert.match(meta1.code, /^[A-Za-z0-9]{8}$/, '短链编号应为 8 位字母数字');
      const meta2 = await shares.create({ title: '测试电球血法', xml: sampleXml, calc: sampleCalc });
      assert.equal(meta2.code, meta1.code, '同构筑同标题应复用短链编号');
      const fetched = await shares.getAndIncrementViews(meta1.code);
      assert(fetched && fetched.meta.views === 1, '读取短链后浏览次数应递增为 1');
      assert.equal(await shares.get('../etc/passwd'), null, '非法路径穿越短链编号应返回 null');
      console.log(`[PASS 5] ShareService 短链生成/去重/计数与安全校验通过 (${meta1.code})`);
    } finally {
      await rm(tmpSharesDir, { recursive: true, force: true });
    }

    // 6. M2 多技能合并总输出 (Full DPS) + groupCount 倍率校验
    const fdps1 = await pool.mutateAndEvaluate(sampleXml, {
      setSkillFullDps: { groupIndex: 5, includeInFullDPS: true, groupCount: 1 }
    });
    assert.equal(fdps1.ok, true);
    assert((fdps1.offence.fullDps ?? 0) > 0, '开启 includeInFullDPS 后 fullDps 应 > 0');
    assert((fdps1.offence.fullDpsSkills?.length ?? 0) >= 1, 'fullDpsSkills 应包含至少 1 条技能');
    const fdps2 = await pool.mutateAndEvaluate(fdps1.xml!, {
      setSkillFullDps: { groupIndex: 5, includeInFullDPS: true, groupCount: 2 }
    });
    assert.equal(fdps2.ok, true);
    assert(
      (fdps2.offence.fullDps ?? 0) > (fdps1.offence.fullDps ?? 0) * 1.8,
      `groupCount=2 (${fdps2.offence.fullDps}) 应接近翻倍大于 groupCount=1 (${fdps1.offence.fullDps})`
    );
    console.log(
      `[PASS 6] Full DPS(x1=${Math.round(fdps1.offence.fullDps!)}, x2=${Math.round(fdps2.offence.fullDps!)}) 校验通过`
    );

    // 7. M2 项链涂油排行 (computeAnointPower) + 一键试涂 (anointAmulet)
    const anointRank = await pool.computeAnointPower(sampleXml);
    assert.equal(anointRank.ok, true);
    assert(anointRank.evaluatedCount > 200, '涂油评估核心节点数应 > 200');
    assert(anointRank.byDps.length >= 5 && anointRank.byEhp.length >= 5, 'DPS/EHP 排行应均有 >= 5 条');
    const topAnoint = anointRank.byDps[0];
    const anointed = await pool.mutateAndEvaluate(sampleXml, {
      anointAmulet: { notableName: topAnoint.name }
    });
    assert.equal(anointed.ok, true);
    assert.equal(anointed.state?.currentAnointName, topAnoint.name, '试涂后 currentAnointName 应匹配');
    assert(
      anointed.offence.combinedDps > sampleCalc.offence.combinedDps,
      `试涂 ${topAnoint.name} 后 DPS (${anointed.offence.combinedDps}) 应高于基准 (${sampleCalc.offence.combinedDps})`
    );
    const cleared = await pool.mutateAndEvaluate(anointed.xml!, {
      anointAmulet: { notableName: null }
    });
    assert.equal(cleared.state?.currentAnointName || '', '', '清除涂油后 currentAnointName 应为空');
    console.log(
      `[PASS 7] 项链涂油批算 (${anointRank.evaluatedCount} 核心, ${anointRank.durationMs}ms) 与试涂「${topAnoint.name}」(+${topAnoint.dpsDeltaPct.toFixed(1)}% DPS) 校验通过`
    );

    // 8. M2 珠宝半径与 From Nothing Keystone 导出校验
    const fnJewel = inspectFn.state?.jewels?.find((j) => (j.fromNothingKeystones?.length ?? 0) > 0);
    assert(fnJewel && fnJewel.fromNothingKeystones![0].nodeId > 0, 'From Nothing 应导出目标核心节点 ID');
    const metaJewel = inspectMeta.state?.jewels?.find((j) => (j.radiusInner ?? 0) > 0 && (j.radiusOuter ?? 0) > (j.radiusInner ?? 0));
    assert(metaJewel, 'Controlled Metamorphosis 应导出有效内外径 radiusInner / radiusOuter');
    console.log(
      `[PASS 8] 珠宝半径数据导出通过 (FromNothing Keystone=${fnJewel.fromNothingKeystones![0].name}, Ring=${metaJewel.radiusInner}~${metaJewel.radiusOuter})`
    );

    // 9. 决斗者 Master at Arms (#50042 Manifold Master) 第三套武器全链路校验
    const duelistBase = await pool.mutateAndEvaluate(BLANK_XML, {
      className: 'Duelist',
      ascendClassName: 'Master at Arms',
      tree: { nodes: [50986, 59915, 62386, 34463, 50042] }
    });
    assert.equal(duelistBase.ok, true);
    assert.equal(
      duelistBase.state?.weaponSetCount,
      3,
      `点亮 Manifold Master (#50042) 后 weaponSetCount 应为 3，实际为 ${duelistBase.state?.weaponSetCount}`
    );
    const ws3MainSlot = duelistBase.state?.items.find((i) => i.slotName === 'Weapon 1 Set 3');
    const ws3OffSlot = duelistBase.state?.items.find((i) => i.slotName === 'Weapon 2 Set 3');
    assert(ws3MainSlot && ws3OffSlot, '解锁第三套武器后应导出 Weapon 1 Set 3 和 Weapon 2 Set 3 槽位');

    const duelistWs3 = await pool.mutateAndEvaluate(duelistBase.xml!, {
      tree: {
        nodes: [50986, 59915, 62386, 34463, 50042],
        weaponSet1Nodes: [],
        weaponSet2Nodes: [],
        weaponSet3Nodes: [59915]
      },
      activeWeaponSet: 3,
      equipItem: {
        slotName: 'Weapon 1 Set 3',
        rawText: 'Rarity: RARE\nTest Greatsword\nCrude Bow\nImplicits: 0'
      },
      setSkillWeaponSet: {
        groupIndex: 1,
        set1: false,
        set2: false,
        set3: true
      }
    });
    assert.equal(duelistWs3.ok, true);
    assert.equal(duelistWs3.state?.defaultWeaponSet, 3, 'defaultWeaponSet 应切换为 3');
    assert.equal(duelistWs3.state?.activeWeaponSet, 3, 'activeWeaponSet 应切换为 3');
    assert(
      duelistWs3.state?.tree.weaponSet3Nodes?.includes(59915),
      'weaponSet3Nodes 应包含节点 59915'
    );
    assert.equal(
      duelistWs3.state?.tree.passivePoints?.weaponSet3Used,
      1,
      'weaponSet3Used 应为 1'
    );
    const equippedWs3 = duelistWs3.state?.items.find((i) => i.slotName === 'Weapon 1 Set 3');
    assert(equippedWs3 && equippedWs3.id > 0, 'Weapon 1 Set 3 应成功装备武器');
    const boundGroup = duelistWs3.state?.skills.find((g) => g.index === 1);
    assert(
      boundGroup && boundGroup.set1 === false && boundGroup.set2 === false && boundGroup.set3 === true,
      `技能组应成功绑定到三号手 (实际: set1=${boundGroup?.set1}, set2=${boundGroup?.set2}, set3=${boundGroup?.set3})`
    );
    console.log('[PASS 9] 决斗者 Master at Arms 第三套武器 (槽位/画笔/默认手持/技能绑定) 全链路校验通过');

    // 10. 暗影刺客 Assassin (#1053 Prospero's Blade) 专属硬币槽按需导出校验
    assert(
      !duelistBase.state?.items.some((i) => i.slotName === "Prospero's Coin 1"),
      "非暗影刺客构筑不应导出空的 Prospero's Coin 1 槽位"
    );
    const assassinCoins = await pool.mutateAndEvaluate(BLANK_XML, {
      className: 'Shadow',
      ascendClassName: 'Assassin',
      tree: { nodes: [44683, 5162, 43404, 1053] }
    });
    assert.equal(assassinCoins.ok, true);
    const coin1 = assassinCoins.state?.items.find((i) => i.slotName === "Prospero's Coin 1");
    const coin2 = assassinCoins.state?.items.find((i) => i.slotName === "Prospero's Coin 2");
    assert(coin1 && coin2, "点亮 Prospero's Blade (#1053) 后应导出 Prospero's Coin 1 和 2 槽位");
    console.log("[PASS 10] 暗影刺客 Assassin Prospero's Coin 1/2 专属槽位按需导出校验通过");

    console.log('ALL REGRESSION CHECKS PASSED!');
  } finally {
    await pool.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
