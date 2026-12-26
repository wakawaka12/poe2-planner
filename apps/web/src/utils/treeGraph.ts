import type { TreeNodeView } from '@poe2-planner/shared';

/**
 * 从已激活集合（包含职业起点）出发，用 BFS 寻找通往 targetId 的最短未点路径
 */
export function findShortestPathToNode(
  startIds: number[],
  allocatedSet: Set<number>,
  targetId: number,
  nodeById: Map<number, TreeNodeView>,
  activeWeaponSet: 0 | 1 | 2 | 3,
  weaponSetMap: Map<number, 1 | 2 | 3>,
  disconnectedAllowedSet?: Set<number>
): number[] {
  if (allocatedSet.has(targetId)) return [];
  const targetNode = nodeById.get(targetId);
  if (!targetNode) return [];

  // 位于半径珠宝可隔空点亮范围内的节点允许直接单独点击激活，无需拉取从起点连过来的整条路径
  if (disconnectedAllowedSet?.has(targetId)) {
    return [targetId];
  }

  const canTraverseFrom = (nodeId: number): boolean => {
    const mode = weaponSetMap.get(nodeId) ?? 0;
    if (activeWeaponSet === 0) return mode === 0;
    return mode === 0 || mode === activeWeaponSet;
  };

  const visited = new Set<number>();
  const prev = new Map<number, number>();
  const queue: number[] = [];

  for (const sid of startIds) {
    if (sid > 0 && nodeById.has(sid)) {
      visited.add(sid);
      queue.push(sid);
    }
  }
  for (const id of allocatedSet) {
    if (!visited.has(id) && canTraverseFrom(id)) {
      visited.add(id);
      queue.push(id);
    }
  }

  let head = 0;
  let found = false;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur === targetId) {
      found = true;
      break;
    }
    const curNode = nodeById.get(cur);
    if (!curNode) continue;

    for (const nextId of curNode.neighbors) {
      if (visited.has(nextId)) continue;
      const nextNode = nodeById.get(nextId);
      if (!nextNode) continue;
      // 非当前目标的职业起点节点不能跨职业中继
      if (nextNode.classesStart && nextNode.classesStart.length > 0 && nextId !== targetId) {
        continue;
      }
      // 不能跨越另一个不同升华的主盘（有 ascendancyName 时通常从升华起点独立连通）
      if (
        nextNode.ascendancyName &&
        targetNode.ascendancyName !== nextNode.ascendancyName &&
        !allocatedSet.has(nextId)
      ) {
        continue;
      }
      if (allocatedSet.has(nextId) && !canTraverseFrom(nextId)) {
        continue;
      }
      visited.add(nextId);
      prev.set(nextId, cur);
      queue.push(nextId);
    }
  }

  if (!found) return [];

  const path: number[] = [];
  let cur: number | undefined = targetId;
  while (cur !== undefined && !allocatedSet.has(cur) && !startIds.includes(cur)) {
    path.push(cur);
    cur = prev.get(cur);
  }
  path.reverse();
  return path;
}

/**
 * 取消某个节点后，从职业起点与升华起点做 BFS，剪除所有失去连通性的孤立节点
 */
export function pruneDisconnectedNodes(
  rootIds: number[],
  candidateSet: Set<number>,
  nodeById: Map<number, TreeNodeView>
): Set<number> {
  const reachable = new Set<number>();
  const queue: number[] = [];

  for (const rid of rootIds) {
    if (rid > 0 && nodeById.has(rid)) {
      reachable.add(rid);
      queue.push(rid);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curNode = nodeById.get(cur);
    if (!curNode) continue;

    for (const nextId of curNode.neighbors) {
      if (reachable.has(nextId)) continue;
      if (candidateSet.has(nextId)) {
        reachable.add(nextId);
        queue.push(nextId);
      }
    }
  }

  const nextAllocated = new Set<number>();
  for (const id of candidateSet) {
    if (reachable.has(id)) {
      nextAllocated.add(id);
    }
  }
  return nextAllocated;
}
