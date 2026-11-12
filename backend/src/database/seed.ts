import source from './data-source.js';
import { seedCatalog } from '../content/catalog-seed.js';
try {
  await source.initialize();
  console.log(`Catalog seed inserted ${await seedCatalog(source)} items`);
} finally {
  if (source.isInitialized) await source.destroy();
}
