import { sameNumbers, supplierWithoutCode } from './chipless-accessories.js';

describe('Excel of accessories without chip', () => {
  it.each([
    ['EMPAQUE DE U 6MM 744-8025-5020 ROLLO 100 METROS', 'EMPAQUE DE U 4MM 744-8025-5020 ROLLO 100 METROS', false],
    ['EMPAQUE ZOCALO 8-10 MM POR METRO', 'EMPAQUE ZOCALO 8-10 MM POR METROS', true],
    ['PUNTO ROJOO', 'PUNTO ROJO', true],
    ['GUIAS 744 INF', 'GUIAS', false],
  ])('%j and %j: same measures %s', (a, b, same) => expect(sameNumbers(a, b)).toBe(same));

  it.each([
    ['COMPONENTES - 2009', 'COMPONENTES'],
    ['PRODUCTOS EUROPEOS - S38312F', 'PRODUCTOS EUROPEOS'],
    ['PACKLINE - UA-138', 'PACKLINE'],
    ['COMPONENTES - 2503 ', 'COMPONENTES'],
    ['JOSE SUAREZ', 'JOSE SUAREZ'],
    ['HERRAJES - BOGOTA', 'HERRAJES - BOGOTA'],
    ['3M', '3M'],
    ['', ''],
  ])('supplier %j is %j', (text, name) => expect(supplierWithoutCode(text)).toBe(name));
});
