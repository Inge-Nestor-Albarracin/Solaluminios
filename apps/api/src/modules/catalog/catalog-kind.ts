// Accessory families (ProductFamily.kind = ACCESSORY) live in the accessories
// warehouse (docs/bitacora.md#canastas-de-accesorios, docs/bitacora.md#venta-de-accesorios): baskets,
// purchases registered by Accesorios and sales. The profile flows (bundles,
// lots, the administrator's purchases, inbound, material requests) refuse them.

// Include for reference lookups that must know the family kind.
export const withFamilyKind = { family: { select: { kind: true } } } as const;

export const isAccessory = (reference: { family: { kind: string } | null } | null) => reference?.family?.kind === 'ACCESSORY';

// Which of these references are accessories, each with its supplier's code
// (screens and PDF write «name · supplier's code · ACC-000»).
export async function accessoryReferenceIds(
  client: { reference: { findMany: (args: { where: { id: { in: string[] }; family: { kind: 'ACCESSORY' } }; select: { id: true; supplierCode: true } }) => Promise<{ id: string; supplierCode: string | null }[]> } },
  ids: string[],
) {
  if (ids.length === 0) return new Map<string, string | null>();
  const rows = await client.reference.findMany({ where: { id: { in: [...new Set(ids)] }, family: { kind: 'ACCESSORY' } }, select: { id: true, supplierCode: true } });
  return new Map(rows.map((row) => [row.id, row.supplierCode]));
}

// Colours with accessoriesOnly (Anolok, N/A).
export const ACCESSORY_COLOR_ONLY = 'es solo para accesorios';

export const ACCESSORY_CATALOG_ONLY =
  'es un accesorio: se maneja en la bodega de accesorios (canastas, compras de Accesorios y ventas), no en los flujos de perfiles';
