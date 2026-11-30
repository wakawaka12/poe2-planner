import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDictionaries } from '@poe2-planner/i18n-bridge';
import { loadTreeMeta } from '../apps/server/src/treeLoader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

async function main() {
  const dict = await loadDictionaries(join(ROOT, 'data', 'dictionaries'));
  const tree = await loadTreeMeta(ROOT, dict);

  let namedNodes = 0;
  let translatedNames = 0;
  let totalStats = 0;
  let translatedStats = 0;
  const samples: Array<{
    name: string;
    nameZhTw: string;
    stats: Array<{ en: string; zhTw: string; translated: boolean }>;
  }> = [];

  for (const n of tree.nodes) {
    if (n.name && !n.classesStart?.length) {
      namedNodes++;
      if (n.nameZhTw && n.nameZhTw !== n.name) {
        translatedNames++;
      }
    }
    for (const s of n.stats) {
      totalStats++;
      if (s.translated) translatedStats++;
    }
    if ((n.isKeystone || n.isNotable) && samples.length < 6 && n.stats.length > 0) {
      samples.push({ name: n.name, nameZhTw: n.nameZhTw, stats: n.stats });
    }
  }

  console.log(
    `Node name coverage: ${translatedNames}/${namedNodes} (${((translatedNames / namedNodes) * 100).toFixed(1)}%)`
  );
  console.log(
    `Node stat coverage: ${translatedStats}/${totalStats} (${((translatedStats / totalStats) * 100).toFixed(1)}%)`
  );
  console.log('Samples:', JSON.stringify(samples, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
