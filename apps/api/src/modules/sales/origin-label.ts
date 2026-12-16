import type { MaterialOrigin } from '../../generated/prisma/client.js';

// Origin as shown to people. Since 16/12/2026 sales lines have no origin
// (any origin serves); lines saved before keep China or Nacional.
export function originLabel(origin: MaterialOrigin | null): string {
  if (origin === 'CHINA') return 'China';
  if (origin === 'NATIONAL') return 'Nacional';
  return 'Cualquiera';
}
