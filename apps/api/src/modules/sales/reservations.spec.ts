import { chooseBundles, type UseCandidate } from './reservations.service.js';

// Candidates in USE_ORDER (oldest opening first).
const loose = (id: string, free: number, locationId: string): UseCandidate => ({ id, free, locationId, tier: 0 });
const closed = (id: string, free: number, locationId: string): UseCandidate => ({ id, free, locationId, tier: 1 });
const chipless = (id: string, free: number, locationId: string): UseCandidate => ({ id, free, locationId, tier: 2 });

describe('chooseBundles', () => {
  it('uses one loose bundle that covers the order by itself (the video case, 17/12/2026)', () => {
    // 3 loose in the warehouse (opened first) and 6 loose in the store: 6 come from the store only.
    expect(chooseBundles([loose('bodega-3', 3, 'bodega'), loose('almacen-6', 6, 'almacen'), closed('c1', 8, 'bodega')], 6)).toEqual([{ bundleId: 'almacen-6', quantity: 6 }]);
  });

  it('keeps loose before closed and completes in the place with more free first', () => {
    // DES-000007: 9 with 3 + 6 loose; no loose bundle covers it alone.
    expect(chooseBundles([loose('bodega-3', 3, 'bodega'), loose('almacen-6', 6, 'almacen'), closed('c1', 8, 'bodega')], 9)).toEqual([
      { bundleId: 'almacen-6', quantity: 6 },
      { bundleId: 'bodega-3', quantity: 3 },
    ]);
  });

  it('prefers a place already used and the oldest covering bundle', () => {
    expect(chooseBundles([loose('a', 2, 'almacen'), closed('b1', 8, 'bodega'), closed('a1', 8, 'almacen'), closed('a2', 8, 'almacen')], 6)).toEqual([
      { bundleId: 'a', quantity: 2 },
      { bundleId: 'a1', quantity: 4 },
    ]);
    expect(chooseBundles([closed('c1', 8, 'bodega'), closed('c2', 8, 'bodega')], 5)).toEqual([{ bundleId: 'c1', quantity: 5 }]);
  });

  it('uses stock without chip last and reports what is missing by giving less', () => {
    expect(chooseBundles([loose('l', 2, 'x'), chipless('s', 10, 'x'), closed('c', 3, 'x')], 7)).toEqual([
      { bundleId: 'l', quantity: 2 },
      { bundleId: 'c', quantity: 3 },
      { bundleId: 's', quantity: 2 },
    ]);
    expect(chooseBundles([loose('l', 2, 'x'), loose('none', 0, 'x')], 5)).toEqual([{ bundleId: 'l', quantity: 2 }]);
  });
});
