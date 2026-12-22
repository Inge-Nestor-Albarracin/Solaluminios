import { useEffect } from 'react'
import { CatalogSelectors } from './CatalogSelectors'
import { Field } from './ui'
import { ORIGIN_LABEL, formatMoney, SALE_TYPE_LABEL, availableByBranch, type AvailabilityGroup, type SaleType, type Supplier } from '../lib/commerce'
import { parseMoney } from '../lib/numbers'
import { useLoad } from '../lib/useLoad'
import { useSession } from '../session/session-context'
import {
  type SalePrice,
  type LineDraft,
  decimal,
  DECIMAL,
  MIN_LENGTH,
  pieceLength,
  lengthError,
  pieceCents,
  metres,
  priceWithTax,
  PRICE_REASON_MIN,
  MONEY_HINT,
  type DiscountAuthorisation,
  lineDiscountError,
  linePrice,
  marginText,
  lineAmounts,
} from '../lib/quoteDraft'

export function LineEditor({
  line,
  index,
  suppliers,
  unitPrice,
  enabledPrice,
  authorisedBy,
  discountAuthorisation,
  myBranch,
  saleType,
  onChange,
  onPrice,
  onRemove,
}: {
  line: LineDraft
  index: number
  // Detal or Ventanería: the minimum length of a piece depends on it.
  saleType: SaleType
  suppliers: Supplier[]
  // The seller's branch (where an order is normally reserved, in all its
  // warehouses and stores; docs/bitacora.md#ordenes-y-reservas), if any.
  myBranch: { id: string; name: string } | null
  // Price used by the line (manual or enabled) and the enabled one.
  unitPrice: string | null
  enabledPrice: string | null
  // Manual line: who authorised exactly this price (null = to authorise).
  authorisedBy: string | null
  // Discount above 3 % on the enabled price: who authorised it.
  discountAuthorisation: DiscountAuthorisation
  onChange: (line: LineDraft) => void
  onPrice: (unitPrice: string | null) => void
  onRemove: (() => void) | null
}) {
  const { referenceId, finishId } = line.catalog
  const { user } = useSession()
  const discountError = lineDiscountError(line, user?.role === 'ADMIN', discountAuthorisation)
  const discountBy = discountAuthorisation && 'by' in discountAuthorisation ? discountAuthorisation.by : null
  const enc = encodeURIComponent
  const loadedAvailability = useLoad<AvailabilityGroup[]>(referenceId && finishId ? `/sales/availability?referenceId=${enc(referenceId)}&finishId=${enc(finishId)}` : null)
  // Sale price configured by administration (no cost or profit reaches sales).
  const price = useLoad<SalePrice>(
    referenceId && finishId
      ? `/sales/price?referenceId=${enc(referenceId)}&finishId=${enc(finishId)}${line.origin ? `&origin=${line.origin}` : ''}${line.supplierId ? `&supplierId=${enc(line.supplierId)}` : ''}`
      : null,
  )
  // While another reference, color or origin loads, the previous answer is
  // not shown as if it were this one's (price, «Sin inventario», stock).
  const priceData = price.loading ? null : price.data
  const availability = { data: loadedAvailability.loading ? null : loadedAvailability.data }
  const loadedPrice = referenceId && finishId && priceData?.available ? (priceData.unitPrice ?? null) : null
  // Sold without inventory («venta sin inventario»): list price, no
  // availability (it is not counted); the warehouse marks the delivery.
  const untracked = Boolean(referenceId && finishId && priceData && priceData.stockTracked === false)
  // Marked «Sin inventario» but with packages with chip: it should be sold
  // with chip (only administration changes the mark).
  const chips = untracked && priceData?.chips && priceData.chips.bundles > 0 ? priceData.chips : null
  // An accessory: sold by units from the baskets of the accessories warehouse.
  const accessory = Boolean(referenceId && finishId && priceData?.accessory)
  const unit = accessory ? 'unid.' : 'perfil'
  const units = accessory ? 'unidades' : 'perfiles'
  useEffect(() => onPrice(loadedPrice), [loadedPrice]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<LineDraft>) => onChange({ ...line, ...patch })
  // Any origin serves unless the line still requires one (older quotes).
  const forOrigin = (availability.data ?? []).filter(
    (g) => g.origin !== 'UNKNOWN' && (!line.origin || g.origin === line.origin) && (!line.supplierId || g.supplier?.id === line.supplierId),
  )
  const unknownGroups = (availability.data ?? []).filter((g) => g.origin === 'UNKNOWN')
  // An order reserves in ONE branch: the seller sees their own branch first
  // and the rest apart, never one total that mixes them.
  const places = availableByBranch(forOrigin)
  // Accessories leave the accessories warehouse, whatever the seller's branch.
  const myPlace = accessory ? null : myBranch
  const here = myPlace ? (places.find((p) => p.id === myPlace.id)?.available ?? 0) : null
  const elsewhere = places.filter((p) => p.id !== myPlace?.id && p.available > 0)
  const available = here ?? places.reduce((total, p) => total + p.available, 0)
  const unknown = availableByBranch(unknownGroups)
    .filter((p) => !myPlace || p.id === myPlace.id)
    .reduce((total, p) => total + p.available, 0)
  const wanted = Number(line.quantity)
  const place = myPlace ? ` en ${myPlace.name}` : ''
  // Not enough, or nothing at all (said before any quantity is typed).
  const short = available === 0 || (Number.isInteger(wanted) && wanted > available)
  const elsewhereText = elsewhere.map((p) => `${p.name}: ${p.available.toLocaleString('es-CO')}`).join(' · ')
  // Kept from a saved quote (the API still accepts it); not chosen by sales.
  const requiredSupplier = line.supplierId ? suppliers.find((s) => s.id === line.supplierId)?.name ?? 'proveedor exigido' : null
  const vatPercent = Number(decimal(line.taxRatePercent))
  // Shorter pieces (docs/bitacora.md#venta-por-medida): profiles of a reference sold
  // by metres; the price shown is that of each piece.
  const byLength = !accessory && priceData?.soldByLength !== false
  // Retal: pieces found loose; no stock is shown nor reserved.
  const retal = saleType === 'OFFCUT'
  const length = pieceLength(line)
  const lengthErr = byLength ? lengthError(line, saleType) : null
  const wholeOnly = Boolean(referenceId && finishId && priceData && !accessory && priceData.soldByLength === false && length)
  const pieceUnit = unitPrice && length !== undefined ? pieceCents(unitPrice, length) / 100 : null
  const unitWithVat = pieceUnit !== null && DECIMAL.test(decimal(line.taxRatePercent)) ? Math.round(pieceUnit * (100 + vatPercent)) / 100 : null
  const amounts = lineAmounts(line, unitPrice)

  return (
    <fieldset className="card quote-line">
      <legend className="quote-line-title">Renglón {index + 1}</legend>
      <div className="form-grid">
        {/* Typing filters the family list (only the family). */}
        <CatalogSelectors
          mode="form"
          searchFamily
          accessories={user?.role === 'ACCESSORIES' ? 'only' : saleType === 'OFFCUT' ? 'exclude' : 'include'}
          value={line.catalog}
          onChange={(catalog) => set({ catalog })}
        />
        <Field label={accessory ? 'Unidades' : retal ? 'Pedazos' : length ? 'Cantidad' : 'Perfiles'}>
          <input type="number" inputMode="numeric" min={1} value={line.quantity} onChange={(e) => set({ quantity: e.target.value })} />
        </Field>
        {byLength ? (
          <Field
            label="Medida por pieza (m)"
            hint={
              saleType === 'OFFCUT'
                ? 'Medida del pedazo de retal, menos de 6 m.'
                : `Déjalo vacío para perfiles completos de 6 m. Si lleva menos, escribe la medida (mínimo ${MIN_LENGTH[saleType]} m en ${SALE_TYPE_LABEL[saleType]}).`
            }
          >
            <input inputMode="decimal" placeholder={saleType === 'OFFCUT' ? 'Ej. 1,5' : '6 (perfil completo)'} value={line.lengthMeters} onChange={(e) => set({ lengthMeters: e.target.value })} />
            {lengthErr ? <span className="field-error">{lengthErr}</span> : null}
          </Field>
        ) : null}
        <Field
          label={untracked ? 'Precio de lista sin IVA' : 'Precio habilitado sin IVA'}
          hint={
            untracked
              ? 'Perfil sin inventario: lo fija administración en la lista de precios; si no hay, usa precio manual.'
              : 'Lo fija administración; si no hay, o el caso lo pide, usa precio manual.'
          }
        >
          <input readOnly value={enabledPrice ? `${formatMoney(enabledPrice)} / ${unit}` : untracked ? 'Sin precio de lista' : 'Sin precio habilitado'} />
        </Field>
        <Field label="Descuento (%)" hint={discountBy && !discountError ? `Autorizado por ${discountBy}` : undefined}>
          <input inputMode="decimal" value={line.discountPercent} onChange={(e) => set({ discountPercent: e.target.value })} />
          {discountError ? <span className="field-error">{discountError}</span> : null}
        </Field>
        {/* Fixed at 19 % (user, 17/12/2026): shown, never edited. */}
        <Field label="IVA de venta (%)" hint="Fijo: 19 %.">
          <input readOnly value="19" aria-readonly="true" />
        </Field>
      </div>
      <label className="check manual-toggle">
        <input
          type="checkbox"
          checked={line.manual}
          onChange={(e) => set({ manual: e.target.checked, ...(e.target.checked && !line.manualPrice && enabledPrice ? { manualPrice: priceWithTax(enabledPrice, line.taxRatePercent) } : {}) })}
        />{' '}
        Precio manual (requiere autorización de un administrador)
      </label>
      {line.manual ? (
        <div className="manual-price">
          <div className="form-grid">
            <Field
              label={`Precio manual con IVA incluido (por ${accessory ? 'unidad' : 'perfil de 6 m'})`}
              hint={
                linePrice(line, null)
                  ? `Sin IVA: ${formatMoney(linePrice(line, null)!)} (IVA ${line.taxRatePercent} %).`
                  : `Lo que paga el cliente por ${accessory ? 'unidad' : 'perfil'}, con el IVA de venta.`
              }
            >
              <input inputMode="decimal" value={line.manualPrice} onChange={(e) => set({ manualPrice: e.target.value })} />
            </Field>
            <Field label="Costo de compra estimado (opcional)" hint="Por perfil; el administrador ve el margen.">
              <input inputMode="decimal" value={line.estimatedCost} onChange={(e) => set({ estimatedCost: e.target.value })} />
            </Field>
          </div>
          <Field
            label="¿Por qué el precio es manual?"
            hint="Obligatorio. Ej.: «No hay disponibilidad aquí; Aluminios XYZ nos lo deja a $9.000; vendiendo a $12.000 ganamos 25 %» o «Cliente especial con precio acordado»."
          >
            <textarea rows={3} maxLength={1000} value={line.priceReason} onChange={(e) => set({ priceReason: e.target.value })} />
          </Field>
          {line.manualPrice && !linePrice(line, null) ? <p className="field-error">{MONEY_HINT}</p> : null}
          {line.priceReason.trim().length > 0 && line.priceReason.trim().length < PRICE_REASON_MIN ? (
            <p className="field-error">Explica un poco más (mínimo {PRICE_REASON_MIN} caracteres).</p>
          ) : null}
          <p className={authorisedBy ? 'manual-status manual-ok' : 'manual-status'}>
            {authorisedBy ? `✓ Precio autorizado por ${authorisedBy}` : 'Sin autorizar: al guardar se envía la solicitud al administrador que elijas.'}
            {marginText(linePrice(line, null), parseMoney(line.estimatedCost)) ? ` · Margen estimado ${marginText(linePrice(line, null), parseMoney(line.estimatedCost))}` : ''}
          </p>
        </div>
      ) : null}
      <div className="quote-line-info">
        {untracked ? (
          <span>
            <span className="badge badge-muted">Sin inventario</span> Este perfil no se controla en el inventario: no se reserva y bodega marca su entrega.
          </span>
        ) : null}
        {chips ? (
          <span className="stock-warning">
            Hay {chips.quantity.toLocaleString('es-CO')} {chips.quantity === 1 ? 'perfil' : 'perfiles'} con chip de esta referencia y color (
            {chips.bundles.toLocaleString('es-CO')} {chips.bundles === 1 ? 'paquete' : 'paquetes'}): se debe vender con chip. Pide a administración
            marcar la referencia «Se inventaría» y vuelve a guardar la cotización.
          </span>
        ) : null}
        {availability.data && !untracked && !retal ? (
          <span>
            Disponible{line.origin ? ` ${ORIGIN_LABEL[line.origin]}` : ''}{line.supplierId ? ' de ese proveedor' : ''}
            {myPlace ? ` en ${myPlace.name} (tu sucursal)` : accessory ? ' en las canastas' : ''}: <strong>{available.toLocaleString('es-CO')}</strong> {units}
            {unknown > 0 ? ` · ${unknown.toLocaleString('es-CO')} más de origen desconocido (no se usan sin clasificar)` : ''}
            {!myPlace && elsewhere.length > 0 ? ` (${elsewhereText})` : ''}
          </span>
        ) : null}
        {availability.data && !untracked && !retal && myPlace && elsewhere.length > 0 ? <span>En otras sucursales: {elsewhereText}</span> : null}
        {availability.data && !untracked && !retal && short ? (
          <span className="stock-warning">
            {available === 0 ? `No hay material disponible${place}.` : `No alcanza${place}: hay ${available.toLocaleString('es-CO')} y pides ${wanted.toLocaleString('es-CO')}.`}{' '}
            {elsewhere.length > 0 && !accessory
              ? 'La orden se reserva en una sola sucursal: al confirmarla elige de cuál sale el material o pide un traslado.'
              : 'Si se confirma así, la orden queda pendiente de abastecimiento.'}
          </span>
        ) : null}
        {line.origin ? (
          <span>
            Esta cotización exige origen {ORIGIN_LABEL[line.origin]}.{' '}
            <button type="button" className="text-button" onClick={() => set({ origin: null })}>
              Vender de cualquier origen
            </button>
          </span>
        ) : null}
        {requiredSupplier ? <span>Proveedor exigido: {requiredSupplier}</span> : null}
        {retal && referenceId && finishId ? (
          <span>
            <span className="badge badge-muted">Retal</span> No se reserva ni descuenta inventario: bodega entrega el pedazo y lo marca como entregado.
          </span>
        ) : null}
        {wholeOnly ? (
          <span className="stock-warning">
            Esta referencia se vende solo en perfiles completos de 6 m.{' '}
            <button type="button" className="text-button" onClick={() => set({ lengthMeters: '' })}>
              Vender perfiles completos
            </button>
          </span>
        ) : null}
        {length && pieceUnit !== null ? (
          <span>
            Cada pieza de {metres(length)} m vale el {(Math.round((length / 6) * 1000) / 10).toLocaleString('es-CO')} % del perfil: <strong>{formatMoney(pieceUnit)}</strong> sin IVA
          </span>
        ) : null}
        {unitWithVat !== null ? (
          <span>
            {length ? `Precio de cada pieza con IVA de venta: ` : 'Precio unitario con IVA de venta: '}<strong>{formatMoney(unitWithVat)}</strong>
          </span>
        ) : null}
        {amounts ? (
          <span>
            Subtotal sin IVA {formatMoney(amounts.subtotal)}
            {amounts.discount > 0 ? ` · Descuento ${formatMoney(amounts.discount)}` : ''} · IVA {formatMoney(amounts.tax)} ·{' '}
            <strong>Total {formatMoney(amounts.total)}</strong>
          </span>
        ) : null}
        {priceData && !priceData.available && !line.manual ? <span className="field-error">{priceData.message} También puedes usar precio manual.</span> : null}
        {price.error ? <span className="field-error">{price.error}</span> : null}
        {onRemove ? <button type="button" className="text-button danger" onClick={onRemove}>Quitar renglón</button> : null}
      </div>
    </fieldset>
  )
}
