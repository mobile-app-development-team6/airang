import source from '../database/data-source.js';
import { importPlaceResearch } from './place-research.js';
try {
  await source.initialize();
  console.log(JSON.stringify(await importPlaceResearch(source)));
} finally {
  if (source.isInitialized) await source.destroy();
}
