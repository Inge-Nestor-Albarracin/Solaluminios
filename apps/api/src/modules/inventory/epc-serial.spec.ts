import { parseSerialEpc, plainReferenceCode, substitutedReferenceCode } from './epc-serial.js';

// Real readings of the first remarked chips (01/12/2026).
describe('serialized EPC', () => {
  it('splits the six parts', () => {
    expect(parseSerialEpc('00E351C1B100201122600003')).toEqual({
      referenceCode: '00E351',
      colorCode: 'C1',
      originCode: 'B1',
      quantity: 2,
      // 0 + month 11 + second fortnight + 2026 (not a print date).
      arrival: { month: 11, half: 2, year: 2026 },
      consecutive: 3,
    });
    expect(parseSerialEpc('f03771c2b100601122600016')).toMatchObject({ referenceCode: 'F03771', colorCode: 'C2', quantity: 6, consecutive: 16 });
    expect(parseSerialEpc('00A061C3B110001122600001')).toMatchObject({ referenceCode: '00A061', quantity: 100 });
  });

  it('is not a serialized chip: factory EPCs and badly written ones', () => {
    // Factory chip (never remarked).
    expect(parseSerialEpc('E2806894000050361D5659CA')).toBeNull();
    // Damaged consecutive and date.
    expect(parseSerialEpc('001101C5B10080112260E5CA')).toBeNull();
    expect(parseSerialEpc('00E369C1B10020111D560006')).toBeNull();
    // A month or fortnight that does not exist, no leading 0, no profiles,
    // no consecutive, wrong length.
    expect(parseSerialEpc('00A009C1B103001322600001')).toBeNull();
    expect(parseSerialEpc('00A009C1B103001132600001')).toBeNull();
    expect(parseSerialEpc('00A009C1B103011122600001')).toBeNull();
    expect(parseSerialEpc('00A009C1B103031022600001')).toBeNull();
    expect(parseSerialEpc('00A009C1B100001122600001')).toBeNull();
    expect(parseSerialEpc('00A009C1B103001122600000')).toBeNull();
    expect(parseSerialEpc('00A009C1B10300112260001')).toBeNull();
  });

  it('names the reference without leading zeros when it has no code of its own', () => {
    expect(plainReferenceCode('00A009')).toBe('A009');
    expect(plainReferenceCode('001101')).toBe('1101');
    expect(plainReferenceCode('000F06')).toBe('F06');
    expect(plainReferenceCode('F03771')).toBe('F03771');
  });

  it('reads D as T and C as U (hexadecimal has no T nor U)', () => {
    expect(substitutedReferenceCode('00D094')).toBe('T094');
    expect(substitutedReferenceCode('000D82')).toBe('T82');
    expect(substitutedReferenceCode('00C068')).toBe('U068');
    // Only a letter followed by digits.
    expect(substitutedReferenceCode('00A009')).toBeNull();
    expect(substitutedReferenceCode('001101')).toBeNull();
    expect(substitutedReferenceCode('00DA01')).toBeNull();
    expect(parseSerialEpc('00D094C1B100803122600006')).toBeNull();
    // December, first fortnight: 012126 (read as a day it would not exist).
    expect(parseSerialEpc('00D094C1B100801212600006')).toMatchObject({ referenceCode: '00D094', quantity: 8, arrival: { month: 12, half: 1, year: 2026 } });
  });
});
