import { pdfFileName } from './sales-documents.service.js';

describe('File name of the PDF', () => {
  const issuedAt = new Date('2026-12-22T15:00:00Z');

  it.each([
    ['Vidrios Peña', 'OV-000012', 'Vidrios Peña - 22-12 - OV-000012.pdf'],
    ['  ACME  S.A.S. ', 'COT-1', 'ACME S.A.S - 22-12 - COT-1.pdf'],
    ['Pérez / Hijos: "La 80"', 'COT-2', 'Pérez Hijos La 80 - 22-12 - COT-2.pdf'],
    ['../..\\x\r\ny', 'COT-3', '.. .. x y - 22-12 - COT-3.pdf'],
    ['???', 'COT-4', '22-12 - COT-4.pdf'],
  ])('%j %s', (customer, number, name) => expect(pdfFileName(customer, number, issuedAt)).toBe(name));

  it('a very long name is cut', () => expect(pdfFileName('A'.repeat(300), 'OV-1', issuedAt)).toHaveLength(80 + ' - 22-12 - OV-1.pdf'.length));

  it('the day is the one in Bogotá, not in UTC', () =>
    expect(pdfFileName('ACME', 'OV-2', new Date('2027-01-01T02:30:00Z'))).toBe('ACME - 31-12 - OV-2.pdf'));
});
