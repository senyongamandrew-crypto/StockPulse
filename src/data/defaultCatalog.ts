import { deriveUnitsPerCase } from '../domain/units';
import type { Product, ProductCategory } from '../types/domain';

interface RawCatalogSeed {
  code: number;
  name: string;
  category: ProductCategory;
  cesPrice: number;
  outPrice: number;
}

/**
 * Complete, untruncated Harris International Uganda default SKU catalog (77 SKUs).
 * Names, categories, Ces prices, and Out prices match the exact field list verbatim.
 */
export const RAW_DEFAULT_CATALOG: readonly RawCatalogSeed[] = [
  { code: 1, name: 'Oner Pineapple 200ml', category: 'Juices & Water', cesPrice: 10000, outPrice: 1000 },
  { code: 2, name: 'Oner Appel 200ml', category: 'Juices & Water', cesPrice: 10000, outPrice: 1000 },
  { code: 3, name: 'Oner mango 200ml', category: 'Juices & Water', cesPrice: 10000, outPrice: 1000 },
  { code: 4, name: 'Rock boom 500ml', category: 'Energy & Malt', cesPrice: 25000, outPrice: 2100 },
  { code: 5, name: 'Milk milky', category: 'Biscuits & Sweets', cesPrice: 33500, outPrice: 3000 },
  { code: 6, name: 'Glucose', category: 'Biscuits & Sweets', cesPrice: 33500, outPrice: 3000 },
  { code: 7, name: 'Riham cola', category: 'Sodas & Sparkling', cesPrice: 9500, outPrice: 1000 },
  { code: 8, name: 'Watsup', category: 'Sodas & Sparkling', cesPrice: 9500, outPrice: 1000 },
  { code: 9, name: 'Exotic dark', category: 'Sodas & Sparkling', cesPrice: 10000, outPrice: 1000 },
  { code: 10, name: 'Exotic tarmarind', category: 'Sodas & Sparkling', cesPrice: 10000, outPrice: 1000 },
  { code: 11, name: 'Oner Appel 300ml', category: 'Juices & Water', cesPrice: 15000, outPrice: 1250 },
  { code: 12, name: 'Oner mango 300ml', category: 'Juices & Water', cesPrice: 15000, outPrice: 1250 },
  { code: 13, name: 'Oner berries 300ml', category: 'Juices & Water', cesPrice: 15000, outPrice: 1250 },
  { code: 14, name: 'Soda water', category: 'Sodas & Sparkling', cesPrice: 9500, outPrice: 1000 },
  { code: 15, name: 'Sky fruity', category: 'Sodas & Sparkling', cesPrice: 10000, outPrice: 1000 },
  { code: 16, name: 'Sky orange', category: 'Sodas & Sparkling', cesPrice: 10000, outPrice: 1000 },
  { code: 17, name: 'Sky critrus', category: 'Sodas & Sparkling', cesPrice: 10000, outPrice: 1000 },
  { code: 18, name: 'Rock boom 320ml', category: 'Energy & Malt', cesPrice: 18000, outPrice: 1500 },
  { code: 19, name: 'Coffee malt', category: 'Energy & Malt', cesPrice: 13000, outPrice: 1500 },
  { code: 20, name: 'Milk and honey', category: 'Biscuits & Sweets', cesPrice: 8500, outPrice: 0 },
  { code: 21, name: 'Sky cola 320ml', category: 'Sodas & Sparkling', cesPrice: 15000, outPrice: 1250 },
  { code: 22, name: "What's up 330ml", category: 'Sodas & Sparkling', cesPrice: 17000, outPrice: 1500 },
  { code: 23, name: 'Super pop', category: 'Biscuits & Sweets', cesPrice: 58000, outPrice: 3000 },
  { code: 24, name: 'Shortcake 180', category: 'Biscuits & Sweets', cesPrice: 36000, outPrice: 3000 },
  { code: 25, name: 'Oner berries 200ml', category: 'Juices & Water', cesPrice: 10000, outPrice: 1000 },
  { code: 26, name: 'Krystal shrink', category: 'Sodas & Sparkling', cesPrice: 7500, outPrice: 1000 },
  { code: 27, name: 'Krystal box', category: 'Sodas & Sparkling', cesPrice: 16000, outPrice: 1000 },
  { code: 28, name: 'Water 600ml', category: 'Juices & Water', cesPrice: 5000, outPrice: 1000 },
  { code: 29, name: 'Water 1.5l', category: 'Juices & Water', cesPrice: 8000, outPrice: 1500 },
  { code: 30, name: 'Oner mango 500ml', category: 'Juices & Water', cesPrice: 24500, outPrice: 2000 },
  { code: 31, name: 'Oner mango 1l', category: 'Juices & Water', cesPrice: 22500, outPrice: 4000 },
  { code: 32, name: 'Oner apple 500ml', category: 'Juices & Water', cesPrice: 24500, outPrice: 2000 },
  { code: 33, name: 'Oner Apple 1l', category: 'Juices & Water', cesPrice: 22500, outPrice: 4000 },
  { code: 34, name: 'Oner Berries 500ml', category: 'Juices & Water', cesPrice: 24500, outPrice: 2000 },
  { code: 35, name: 'Oner Guaver 500ml', category: 'Juices & Water', cesPrice: 24500, outPrice: 2000 },
  { code: 36, name: 'Oner Berries 1l', category: 'Juices & Water', cesPrice: 22500, outPrice: 4000 },
  { code: 37, name: 'Red 84', category: 'Energy & Malt', cesPrice: 14000, outPrice: 0 },
  { code: 38, name: 'Milk G 300pkts', category: 'Biscuits & Sweets', cesPrice: 25500, outPrice: 2400 },
  { code: 39, name: 'Bonge', category: 'Biscuits & Sweets', cesPrice: 33000, outPrice: 3000 },
  { code: 40, name: 'Marie 120', category: 'Biscuits & Sweets', cesPrice: 47000, outPrice: 3500 },
  { code: 41, name: 'Jourghut', category: 'Biscuits & Sweets', cesPrice: 77000, outPrice: 5000 },
  { code: 42, name: 'Jars 1kg', category: 'Biscuits & Sweets', cesPrice: 76000, outPrice: 13000 },
  { code: 43, name: 'Rapid', category: 'Biscuits & Sweets', cesPrice: 78000, outPrice: 6500 },
  { code: 44, name: 'Ginger 200', category: 'Biscuits & Sweets', cesPrice: 53000, outPrice: 4500 },
  { code: 45, name: 'Ginger 125', category: 'Biscuits & Sweets', cesPrice: 39000, outPrice: 3250 },
  { code: 46, name: 'Digestive 320', category: 'Biscuits & Sweets', cesPrice: 64000, outPrice: 5400 },
  { code: 47, name: 'Digestive 160', category: 'Biscuits & Sweets', cesPrice: 42000, outPrice: 3500 },
  { code: 48, name: 'Minto classic', category: 'Biscuits & Sweets', cesPrice: 37000, outPrice: 3500 },
  { code: 49, name: 'Minto lemon', category: 'Biscuits & Sweets', cesPrice: 37000, outPrice: 3500 },
  { code: 50, name: 'Butter milk', category: 'Biscuits & Sweets', cesPrice: 36000, outPrice: 3000 },
  { code: 51, name: 'Chocomint', category: 'Biscuits & Sweets', cesPrice: 44000, outPrice: 4000 },
  { code: 52, name: 'caramela', category: 'Biscuits & Sweets', cesPrice: 42000, outPrice: 2000 },
  { code: 53, name: 'asserted cream', category: 'Biscuits & Sweets', cesPrice: 17000, outPrice: 1000 },
  { code: 54, name: 'Butter cookies 200', category: 'Biscuits & Sweets', cesPrice: 51000, outPrice: 4250 },
  { code: 55, name: 'Butter cookies 100', category: 'Biscuits & Sweets', cesPrice: 32000, outPrice: 2700 },
  { code: 56, name: 'Bourbon 160', category: 'Biscuits & Sweets', cesPrice: 36000, outPrice: 3000 },
  { code: 57, name: 'Cake bar', category: 'Biscuits & Sweets', cesPrice: 112000, outPrice: 9500 },
  { code: 58, name: 'Cream60', category: 'Biscuits & Sweets', cesPrice: 5000, outPrice: 0 },
  { code: 59, name: 'Assorted cream 420', category: 'Biscuits & Sweets', cesPrice: 54000, outPrice: 5000 },
  { code: 60, name: 'Creamy crunchy', category: 'Biscuits & Sweets', cesPrice: 88000, outPrice: 11000 },
  { code: 61, name: 'Bon boni', category: 'Biscuits & Sweets', cesPrice: 29000, outPrice: 2500 },
  { code: 62, name: 'Sky apple', category: 'Sodas & Sparkling', cesPrice: 10000, outPrice: 1000 },
  { code: 63, name: 'Max boom', category: 'Energy & Malt', cesPrice: 56000, outPrice: 7500 },
  { code: 64, name: 'frooties', category: 'Biscuits & Sweets', cesPrice: 44000, outPrice: 4000 },
  { code: 65, name: 'Assorted choco', category: 'Biscuits & Sweets', cesPrice: 76000, outPrice: 12500 },
  { code: 66, name: 'Sky view orange 500', category: 'Sodas & Sparkling', cesPrice: 14000, outPrice: 1500 },
  { code: 67, name: 'Sky (p)', category: 'Sodas & Sparkling', cesPrice: 96000, outPrice: 16500 },
  { code: 68, name: 'Assorted gumblast', category: 'Biscuits & Sweets', cesPrice: 56000, outPrice: 5000 },
  { code: 69, name: 'Lavita apple malt', category: 'Energy & Malt', cesPrice: 10000, outPrice: 1000 },
  { code: 70, name: 'Lavita 500ml', category: 'Energy & Malt', cesPrice: 17000, outPrice: 3500 },
  { code: 71, name: 'Lavita pineapple', category: 'Energy & Malt', cesPrice: 10000, outPrice: 1000 },
  { code: 72, name: 'Cafe', category: 'Biscuits & Sweets', cesPrice: 48000, outPrice: 1600 },
  { code: 73, name: 'Fortunes pop', category: 'Biscuits & Sweets', cesPrice: 68000, outPrice: 8000 },
  { code: 74, name: 'Jars 500g', category: 'Biscuits & Sweets', cesPrice: 51000, outPrice: 8500 },
  { code: 75, name: 'Funtime fruity', category: 'Biscuits & Sweets', cesPrice: 9500, outPrice: 1000 },
  { code: 76, name: 'Rockboom silver', category: 'Energy & Malt', cesPrice: 18000, outPrice: 1500 },
  { code: 77, name: 'Water 320ml', category: 'Juices & Water', cesPrice: 5500, outPrice: 0 },
] as const;

export const DEFAULT_CATALOG_VERSION = 1;

export function buildDefaultCatalog(nowIso = new Date().toISOString()): Product[] {
  return RAW_DEFAULT_CATALOG.map((item) => ({
    id: `sku-${String(item.code).padStart(2, '0')}`,
    code: item.code,
    name: item.name,
    category: item.category,
    cesPrice: item.cesPrice,
    outPrice: item.outPrice,
    unitsPerCase: deriveUnitsPerCase(item.cesPrice, item.outPrice),
    isUnitsPerCaseCustom: false,
    isBuiltIn: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));
}
