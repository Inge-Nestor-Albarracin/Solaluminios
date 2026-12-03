// Serialized chips remarked from the packing list (China does not encode
// them). A 96-bit EPC, 24 hexadecimal characters:
//
//   00E351 | C1    | B1     | 002 | 0 11 2 26                    | 00003
//   REF    | COLOR | ORIGIN | QTY | 0 + MONTH + FORTNIGHT + YEAR | CONSECUTIVE
//     6    |   2   |   2    |  3  |              6               |     5
//
// REF, COLOR and ORIGIN are codes translated by tables (Reference.epcCode,
// Finish.epcCode, EpcOriginCode); QTY is the profiles per package; the date
// is when the container arrives (user, 03/12/2026: month, fortnight 1 or 2,
// year; 011226 = November 2026, second fortnight), not the print date; the
// consecutive restarts per reference and color of each print. A chip that
// does not have this shape is a factory EPC and is registered by hand.

export interface SerialEpc {
  referenceCode: string;
  colorCode: string;
  originCode: string;
  // Profiles per package.
  quantity: number;
  // Arrival of the container: month (1–12), fortnight (1 or 2) and year.
  arrival: { month: number; half: 1 | 2; year: number };
  consecutive: number;
}

const SHAPE = /^([0-9A-F]{6})([0-9A-F]{2})([0-9A-F]{2})(\d{3})0(\d{2})([12])(\d{2})(\d{5})$/;

// The parts of a serialized EPC, or null when it is not one (a factory chip,
// or one written badly: wrong length, letters where digits go, a month that
// does not exist, no profiles).
export function parseSerialEpc(value: string): SerialEpc | null {
  const match = SHAPE.exec(value.trim().toUpperCase());
  if (!match) return null;
  const [, referenceCode, colorCode, originCode, quantity, month, half, year, consecutive] = match;
  if (Number(month) < 1 || Number(month) > 12) return null;
  if (Number(quantity) < 1 || Number(consecutive) < 1) return null;
  return {
    referenceCode,
    colorCode,
    originCode,
    quantity: Number(quantity),
    arrival: { month: Number(month), half: Number(half) as 1 | 2, year: 2000 + Number(year) },
    consecutive: Number(consecutive),
  };
}

// The reference code a chip names when the reference has no code of its own:
// the EPC code without its leading zeros (00A009 → A009, 001101 → 1101).
export const plainReferenceCode = (referenceCode: string) => referenceCode.replace(/^0+/, '');

// Hexadecimal stops at F: the remarking writes T as D and U as C (user,
// 02/12/2026; the planner's sheet: «U cambia por C»). 00D094 is T094, 000D82
// is T82 and 00C068 is U068, unless a reference with that code exists
// (D094, C068) or has its own chip code.
const LETTER_FOR = { D: 'T', C: 'U' } as const;
export function substitutedReferenceCode(referenceCode: string): string | null {
  const plain = plainReferenceCode(referenceCode);
  const letter = LETTER_FOR[plain.charAt(0) as keyof typeof LETTER_FOR];
  return letter && /^[0-9]+$/.test(plain.slice(1)) ? `${letter}${plain.slice(1)}` : null;
}
