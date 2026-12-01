import { parseSerialEpc, plainReferenceCode } from './epc-serial.js';

// Real readings of the first remarked chips (01/12/2026).
describe('serialized EPC', () => {
  it('splits the six parts', () => {
    expect(parseSerialEpc('00E351C1B100201122600003')).toEqual({
      referenceCode: '00E351',
      colorCode: 'C1',
      originCode: 'B1',
      quantity: 2,
      printedOn: '2026-12-01',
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
    // A date that does not exist, no profiles, no consecutive, wrong length.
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
});
