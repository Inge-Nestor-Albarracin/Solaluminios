import { shareBundle } from './validation.js';

describe('shareBundle', () => {
  const line = (dispatchLineId: string, need: number, own = 0) => ({ dispatchLineId, need, own });
  const text = (shares: ReturnType<typeof shareBundle>) => shares.map((s) => `${s.dispatchLineId}:${s.quantity}`).join(' ');

  it('gives the bundle to the line that has it reserved, wherever the line is', () => {
    expect(text(shareBundle([line('a', 4), line('b', 4), line('c', 4, 4)], 0))).toBe('c:4');
  });

  it('never takes for one line what another line of the dispatch has reserved', () => {
    // 10 profiles: 4 for a, 4 for b, 2 free.
    expect(text(shareBundle([line('a', 6, 4), line('b', 4, 4), line('c', 4)], 2))).toBe('a:6 b:4');
    expect(text(shareBundle([line('a', 4, 4), line('b', 4, 4), line('c', 4)], 2))).toBe('a:4 b:4 c:2');
  });

  it('puts a free bundle first where it fits exactly, then goes on with the next lines', () => {
    expect(text(shareBundle([line('a', 2), line('b', 4)], 4))).toBe('b:4');
    expect(text(shareBundle([line('a', 4), line('b', 4), line('c', 4)], 10))).toBe('a:4 b:4 c:2');
  });

  it('gives nothing when nothing is needed or nothing is free', () => {
    expect(shareBundle([line('a', 0)], 4)).toEqual([]);
    expect(shareBundle([line('a', 4)], 0)).toEqual([]);
    expect(shareBundle([line('a', 4)], -2)).toEqual([]);
  });
});
