import type { Promotion } from '../types/domain';

/**
 * Three default active promotions pre-loaded for immediate Phase 2 testing.
 * References immutable Phase 1 built-in SKU IDs without modifying any catalog SKU or price:
 *   - #04 Rock boom 500ml (sku-04): 15 Ces + 1 Ces Free
 *   - #76 Rockboom silver (sku-76): 20 Ces + 1 Ces Free
 *   - #07 Riham cola (sku-07):      2 Ces + 1 Out Free
 */
export function buildDefaultPromotions(nowIso = new Date().toISOString()): Promotion[] {
  return [
    {
      id: 'promo-default-rockboom-500',
      name: 'Rock boom 500ml (15 + 1 Ces)',
      type: 'same_item_case',
      active: true,
      triggerProductId: 'sku-04',
      triggerCes: 15,
      rewardProductId: 'sku-04',
      bonusCes: 1,
      bonusOut: 0,
      note: 'Standard depot case bonus — scales automatically on multiples of 15 Ces.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'promo-default-rockboom-silver',
      name: 'Rockboom silver (20 + 1 Ces)',
      type: 'same_item_case',
      active: true,
      triggerProductId: 'sku-76',
      triggerCes: 20,
      rewardProductId: 'sku-76',
      bonusCes: 1,
      bonusOut: 0,
      note: 'Standard depot case bonus — scales automatically on multiples of 20 Ces.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'promo-default-riham-cola',
      name: 'Riham cola (2 Ces + 1 Out)',
      type: 'mixed_unit',
      active: true,
      triggerProductId: 'sku-07',
      triggerCes: 2,
      rewardProductId: 'sku-07',
      bonusCes: 0,
      bonusOut: 1,
      note: 'Mixed-unit depot bonus — 1 loose bottle free for every 2 paid cases.',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}
