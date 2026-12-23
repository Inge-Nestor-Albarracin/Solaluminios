import { checkParts, newPart, payloadParts, type Part } from '../lib/paymentParts'
import { PaymentParts } from '../components/PaymentParts'
import { useEffect, useRef, useState } from 'react'
import { ApiError, describeError } from '../api/client'
import { CustomerPicker } from '../components/CustomerPicker'
import { DownloadPdfButton } from '../components/DownloadPdfButton'
import { Field, Loading, Notice, PageHeader } from '../components/ui'
import {
  piecesText,
  restrictionText,
  PAYMENT_METHOD_LABEL,
  PAYMENT_TERMS_HINT,
  ENTITY_PLACEHOLDER,
  ENTITY_QUESTION,
  type TransferEntity,
  PRICING_LABEL,
  SELLER_GLOBAL_DISCOUNT_LIMIT,
  formatMoney,
  formatPercent,
  formatUnitCost,
  paymentLabel,
  totalsParts,
  SALE_TYPE_LABEL,
  hasLabour,
  type Customer,
  type PaymentMethod,
  type Quote,
  type SaleType,
  type Supplier,
} from '../lib/commerce'
import { formatDateTime, lineMaterial } from '../lib/format'
import { parseMoney } from '../lib/numbers'
import { notifyRequestUpdatesChanged } from '../lib/requestUpdates'
import { useMyBranch } from '../lib/myBranch'
import { useLoad } from '../lib/useLoad'
import { uuid } from '../lib/uuid'
import { useUnsavedWork } from '../pwa/workGuard'
import { hasCostAccess, useSession } from '../session/session-context'
import type { Navigate } from './navigation'
import {
  type LineDraft,
  isBlankLine,
  withFreeLine,
  decimal,
  DECIMAL,
  pieceLength,
  lengthError,
  unitWithTax,
  priceWithTax,
  PRICE_REASON_MIN,
  MONEY_HINT,
  LARGE_SERVICE,
  serviceValue,
  discountAuthorisations,
  lineDiscountError,
  linePrice,
  draftKey,
  savedKey,
  type Amounts,
  lineAmounts,
  validGlobalDiscount,
  documentPreview,
} from '../lib/quoteDraft'
import { DiscountRequests } from '../components/QuoteRequests'
import { LineEditor } from '../components/QuoteLineEditor'

export function QuoteView({ id, navigate }: { id?: string; navigate: Navigate }) {
  const existing = useLoad<Quote>(id ? `/quotes/${encodeURIComponent(id)}` : null)
  if (id && existing.loading && !existing.data) return <Loading />
  if (id && existing.error && !existing.data) return <Notice kind="error">{existing.error}</Notice>
  // The editor starts from the saved quote (remounted when it changes).
  return (
    <QuoteEditor
      key={
        existing.data
          ? `${existing.data.id}:${existing.data.status}:${existing.data.total}:${existing.data.lines.length}:${existing.data.globalDiscountPercent}:${existing.data.discountRequests[0]?.id ?? ''}:${existing.data.discountRequests[0]?.status ?? ''}`
          : 'new'
      }
      id={id}
      quote={existing.data}
      reload={existing.reload}
      navigate={navigate}
    />
  )
}

function QuoteEditor({ id, quote, reload, navigate }: { id?: string; quote: Quote | null; reload: () => void; navigate: Navigate }) {
  const { request, user } = useSession()
  const isAdmin = user?.role === 'ADMIN'
  // Manual prices: authorised by saving only by an administrator with access
  // to costs; a limited administrator asks, like a seller.
  const approvesPrices = hasCostAccess(user)
  const suppliers = useLoad<Supplier[]>('/suppliers?active=true')
  const myBranch = useMyBranch()
  const [customer, setCustomer] = useState<Pick<Customer, 'id' | 'name' | 'taxId'> | null>(
    quote ? { id: quote.customerId, name: quote.customerName, taxId: quote.customer?.taxId ?? null } : null,
  )
  const customerId = customer?.id ?? ''
  const [newCustomer, setNewCustomer] = useState<{ name: string; taxId: string } | null>(null)
  const [validUntil, setValidUntil] = useState(quote?.validUntil?.slice(0, 10) ?? '')
  const [notes, setNotes] = useState(quote?.notes ?? '')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>(quote?.paymentMethod ?? '')
  const [paymentTerms, setPaymentTerms] = useState(quote?.paymentTerms ?? '')
  const [drafts, setDrafts] = useState<LineDraft[]>(() => withFreeLine(
    quote
      ? quote.lines.map((line) => ({
          key: line.id,
          catalog: { familyId: '', referenceId: line.referenceId, finishId: line.finishId },
          origin: line.origin,
          supplierId: line.supplierId ?? '',
          quantity: String(line.quantity),
          lengthMeters: line.lengthMeters ? String(Number(line.lengthMeters)).replace('.', ',') : '',
          discountPercent: line.discountPercent,
          // VAT is fixed at 19 %: a quote saved with another rate is
          // re-saved at 19 %.
          taxRatePercent: '19',
          manual: line.manualPrice,
          manualPrice: line.manualPrice ? priceWithTax(line.unitPrice, '19') : '',
          priceReason: line.priceReason ?? '',
          estimatedCost: line.estimatedUnitCost ? String(Number(line.estimatedUnitCost)) : '',
        }))
      : [],
  ))
  // There is always a free line at the end; the empty ones do not count.
  const typed = drafts.filter((line) => !isBlankLine(line))
  const lines = typed.length > 0 ? typed : drafts.slice(0, 1)
  // «Detal» / «Ventanería» and its labour (assembly, installation).
  const [saleType, setSaleType] = useState<SaleType>(quote?.saleType ?? 'RETAIL')
  const [assembly, setAssembly] = useState(quote && Number(quote.assemblyAmount) > 0 ? String(Number(quote.assemblyAmount)) : '')
  const [installation, setInstallation] = useState(quote && Number(quote.installationAmount) > 0 ? String(Number(quote.installationAmount)) : '')
  // Labour removed when switching to «Detal» (shown, never silent).
  const [labourCleared, setLabourCleared] = useState<string | null>(null)
  // Large labour amounts the user already confirmed once.
  const [confirmedLarge, setConfirmedLarge] = useState<string | null>(null)
  const [largeWarning, setLargeWarning] = useState<string | null>(null)
  // Global discount of the whole quote (after line discounts, before IVA).
  const [globalDiscount, setGlobalDiscount] = useState(quote ? String(Number(quote.globalDiscountPercent)) : '0')
  const pendingPrice = quote?.discountRequests.find((r) => r.kind === 'MANUAL_PRICE' && r.status === 'PENDING') ?? null
  const [approverId, setApproverId] = useState(pendingPrice?.approver.id ?? '')
  const [discountReason, setDiscountReason] = useState('')
  // The API refused a save that cancels an open manual-price request: the
  // user confirms losing its progress.
  const [confirmReplace, setConfirmReplace] = useState(false)
  // Configured sale price per line key, reported by each line editor.
  const [prices, setPrices] = useState<Record<string, string | null>>({})
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const convertKey = useRef<string | null>(null)
  // Converting: payment method (required for the order) and whether it
  // needs an electronic invoice (then the customer needs NIT / ID and e-mail).
  const [converting, setConverting] = useState<{
    method: PaymentMethod | ''
    terms: string
    billing: boolean
    taxId: string
    email: string
    parts: Part[]
    // Where the transfer (or its part) was received: required, never preset.
    entity: string
    // Part paid with the customer's saldo a favor (from returns); '' = none.
    credit: string
  } | null>(null)
  // One request at a time: a double click must not create two quotes (the
  // state update of `busy` arrives one render too late to stop it).
  const inFlight = useRef(false)
  const once = async (work: () => Promise<void>) => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      await work()
    } finally {
      inFlight.current = false
    }
  }

  useUnsavedWork(dirty ? 'Cotización con cambios sin guardar' : null)

  // The seller sees here the answers to its requests: the menu notice of
  // those answers goes away.
  const answeredForMe = (quote?.discountRequests ?? []).filter(
    (r) => r.requestedBy.id === user?.id && (r.status === 'APPROVED' || r.status === 'REJECTED'),
  ).length
  useEffect(() => {
    if (!quote || answeredForMe === 0) return
    request<{ seen: number }>(`/quotes/${encodeURIComponent(quote.id)}/request-updates/seen`, { method: 'POST' })
      .then(({ data }) => {
        if (data.seen > 0) notifyRequestUpdatesChanged()
      })
      .catch(() => undefined)
  }, [quote?.id, answeredForMe, request]) // eslint-disable-line react-hooks/exhaustive-deps

  const editable = !id || quote?.status === 'DRAFT'
  const globalValue = decimal(globalDiscount || '0')
  const globalValid = validGlobalDiscount(globalValue)
  const draftAmounts = lines.map((line) => lineAmounts(line, linePrice(line, prices[line.key] ?? null)))
  // Base of the global discount as drafted (subtotal − line discounts), in cents.
  const draftBaseCents = draftAmounts.every((amounts) => amounts !== null)
    ? (draftAmounts as Amounts[]).reduce((total, amounts) => total + Math.round((amounts.subtotal - amounts.discount) * 100), 0)
    : null
  // A global discount an administrator authorised covers its percentage
  // while the base does not grow (the API's rule).
  const approvedGlobal = quote?.globalDiscountApprovedPercent ? Number(quote.globalDiscountApprovedPercent) : null
  const approvedBaseCents = quote?.globalDiscountApprovedBase ? Math.round(Number(quote.globalDiscountApprovedBase) * 100) : null
  const approvalOutgrown =
    !isAdmin && approvedGlobal !== null && approvedGlobal > SELLER_GLOBAL_DISCOUNT_LIMIT && approvedBaseCents !== null && draftBaseCents !== null && draftBaseCents > approvedBaseCents
  // What this user applies without asking (SALES: 3 %, or what was approved).
  const globalLimit = isAdmin
    ? 100
    : draftBaseCents === null
      ? quote
        ? Number(quote.globalDiscountLimit)
        : SELLER_GLOBAL_DISCOUNT_LIMIT
      : approvedGlobal !== null && !approvalOutgrown
        ? Math.max(SELLER_GLOBAL_DISCOUNT_LIMIT, approvedGlobal)
        : SELLER_GLOBAL_DISCOUNT_LIMIT
  const needsApproval = !isAdmin && globalValid && Number(globalValue) > globalLimit
  const pendingDiscount = quote?.discountRequests.find((r) => r.kind === 'GLOBAL_DISCOUNT' && r.status === 'PENDING') ?? null
  const pendingRequest = quote?.discountRequests.find((r) => r.status === 'PENDING') ?? null
  // Asking: the quote keeps the discount it already has until approval (no
  // more than this user may apply alone at the drafted base).
  const appliedGlobal = quote ? String(Math.min(Number(quote.globalDiscountPercent), globalLimit)) : '0'
  const willRequest = needsApproval && !pendingDiscount
  // Who authorised each manual draft line exactly as it is (same rule as the API).
  const authorisedBy = (() => {
    const pool = new Map<string, string[]>()
    for (const saved of quote?.lines ?? []) {
      if (!saved.manualPrice || !saved.manualApprovedBy) continue
      const key = savedKey(saved)
      pool.set(key, [...(pool.get(key) ?? []), saved.manualApprovedBy.name])
    }
    return Object.fromEntries(lines.map((line) => [line.key, line.manual ? (pool.get(draftKey(line))?.shift() ?? (approvesPrices ? user?.name ?? null : null)) : null]))
  })()
  const manualToAuthorise = !approvesPrices && lines.some((line) => line.manual && !authorisedBy[line.key])
  const manualValid = lines.every((line) => !line.manual || (linePrice(line, null) !== null && line.priceReason.trim().length >= PRICE_REASON_MIN && (!line.estimatedCost.trim() || (DECIMAL.test(parseMoney(line.estimatedCost)) && Number(parseMoney(line.estimatedCost)) > 0))))
  // A chosen profile with no list or enabled price and no manual price: the
  // API refuses to save it, so the button says so first.
  const unpricedLine = lines.findIndex((line) => line.catalog.referenceId && line.catalog.finishId && !line.manual && !prices[line.key])
  const discountApprovals = discountAuthorisations(quote?.lines ?? [], lines)
  const discountsValid = lines.every((line) => lineDiscountError(line, isAdmin, discountApprovals[line.key]) === null)
  const lengthsValid = lines.every((line) => lengthError(line, saleType) === null)
  // Unauthorised manual lines as drafted vs. as saved (what an open request
  // covers): a difference means a new request (and losing the open one).
  const draftUnauthorised = lines
    .map((line, index) => (line.manual && !authorisedBy[line.key] ? `${index + 1}:${draftKey(line)}` : null))
    .filter(Boolean)
    .join('|')
  const savedUnauthorised = (quote?.lines ?? [])
    .filter((line) => line.manualPrice && !line.manualApprovedBy)
    .map((line) => `${line.lineNo}:${savedKey(line)}`)
    .join('|')
  const manualChanged = draftUnauthorised !== savedUnauthorised
  // Unauthorised manual prices are sent for authorisation on save, unless the
  // open request still covers them as they are.
  const willRequestPrice = manualToAuthorise && (!pendingPrice || manualChanged)
  const needsApprover = willRequest || willRequestPrice
  // A manual price goes to an administrator with access to costs (who can
  // also answer a discount request of the same save).
  const approvers = useLoad<{ id: string; name: string }[]>(needsApprover ? (willRequestPrice ? '/sales/price-approvers' : '/sales/discount-approvers') : null)
  const unauthorisedSaved = (quote?.lines ?? []).some((line) => line.manualPrice && !line.manualApprovedBy)
  const windows = saleType === 'WINDOWS'
  const assemblyValue = windows ? serviceValue(assembly) : '0'
  const installationValue = windows ? serviceValue(installation) : '0'
  const servicesValid = assemblyValue !== null && installationValue !== null
  const materialTotals = draftAmounts.every((amounts) => amounts !== null)
    ? documentPreview(draftAmounts as Amounts[], globalValid ? Number(needsApproval ? appliedGlobal : globalValue) : 0)
    : null
  const draftTotals =
    materialTotals && servicesValid
      ? {
          ...materialTotals,
          assemblyAmount: assemblyValue,
          installationAmount: installationValue,
          total: (Number(materialTotals.total) + Number(assemblyValue) + Number(installationValue)).toFixed(2),
        }
      : materialTotals
  const update = (line: LineDraft) => {
    setDirty(true)
    setDrafts((current) => withFreeLine(current.map((item) => (item.key === line.key ? line : item))))
  }

  const createCustomer = () => once(async () => {
    if (!newCustomer?.name.trim()) return
    try {
      const { data } = await request<Customer>('/customers', { method: 'POST', body: { name: newCustomer.name.trim(), ...(newCustomer.taxId.trim() ? { taxId: newCustomer.taxId.trim() } : {}) } })
      setCustomer(data)
      setDirty(true)
      setNewCustomer(null)
    } catch (err) {
      setError(describeError(err))
    }
  })

  const payload = () => ({
    customerId,
    ...(validUntil ? { validUntil } : {}),
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    ...(paymentMethod ? { paymentMethod } : {}),
    saleType,
    ...(windows ? { assemblyAmount: assemblyValue ?? '0', installationAmount: installationValue ?? '0' } : {}),
    ...(paymentTerms.trim() ? { paymentTerms: paymentTerms.trim() } : {}),
    globalDiscountPercent: needsApproval ? appliedGlobal : globalValue,
    lines: lines.map((line) => ({
      referenceId: line.catalog.referenceId,
      finishId: line.catalog.finishId,
      ...(line.origin ? { origin: line.origin } : {}),
      ...(line.supplierId ? { supplierId: line.supplierId } : {}),
      quantity: Number(line.quantity),
      ...(pieceLength(line) ? { lengthMeters: String(pieceLength(line)) } : {}),
      discountPercent: decimal(line.discountPercent || '0'),
      taxRatePercent: decimal(line.taxRatePercent),
      ...(line.manual
        ? {
            // Typed with VAT; the quote keeps it without VAT.
            manualUnitPrice: linePrice(line, null) ?? '',
            priceReason: line.priceReason.trim(),
            ...(line.estimatedCost.trim() ? { estimatedUnitCost: parseMoney(line.estimatedCost) } : {}),
          }
        : {}),
    })),
  })

  const save = (replace = false) => once(async () => {
    const large = [
      ['Ensamble', Number(assemblyValue ?? 0)],
      ['Instalación', Number(installationValue ?? 0)],
    ].filter(([, value]) => Number(value) >= LARGE_SERVICE) as [string, number][]
    const largeKey = `${assemblyValue}|${installationValue}`
    if (large.length > 0 && confirmedLarge !== largeKey) {
      setConfirmedLarge(largeKey)
      setLargeWarning(
        `¿Seguro? ${large.map(([label, value]) => `${label} de ${formatMoney(value)}`).join(' e ')} es un valor alto. Revísalo; si es correcto, pulsa otra vez el botón de guardar.`,
      )
      return
    }
    setLargeWarning(null)
    setBusy(true)
    setError(null)
    setConfirmReplace(false)
    try {
      const { data } = await request<Quote>(id ? `/quotes/${encodeURIComponent(id)}` : '/quotes', {
        method: id ? 'PATCH' : 'POST',
        body: { ...payload(), ...(replace ? { replacePendingPriceRequest: true } : {}) },
      })
      setDirty(false)
      const stillPending = data.discountRequests.some((r) => r.kind === 'MANUAL_PRICE' && r.status === 'PENDING')
      if (!approvesPrices && data.lines.some((line) => line.manualPrice && !line.manualApprovedBy) && !stillPending) {
        try {
          await request(`/quotes/${encodeURIComponent(data.id)}/price-requests`, { method: 'POST', body: { approverId } })
        } catch (err) {
          setError(`La cotización se guardó, pero la solicitud de precio manual no se envió: ${describeError(err)}`)
        }
      }
      if (willRequest) {
        try {
          await request(`/quotes/${encodeURIComponent(data.id)}/discount-requests`, {
            method: 'POST',
            body: { percent: globalValue, approverId, ...(discountReason.trim() ? { reason: discountReason.trim() } : {}) },
          })
        } catch (err) {
          setError(`La cotización se guardó, pero la solicitud de descuento no se envió: ${describeError(err)}`)
        }
      }
      if (!id) navigate({ name: 'quote', id: data.id })
      else reload()
    } catch (err) {
      // An open manual-price request would be lost: ask first.
      if (err instanceof ApiError && err.status === 409 && /se pierde su avance/.test(describeError(err))) setConfirmReplace(true)
      else setError(describeError(err))
    } finally {
      setBusy(false)
    }
  })

  const convert = (payment: {
    method: PaymentMethod
    terms: string
    billing: boolean
    customerData: { taxId: string; email: string } | null
    parts: Part[]
    transferEntityId: string | null
    creditAmount: string | null
  }) => once(async () => {
    if (!id) return
    setBusy(true)
    setError(null)
    convertKey.current ??= uuid()
    try {
      if (payment.billing && payment.customerData && quote) {
        await request(`/customers/${encodeURIComponent(quote.customerId)}/billing-data`, { method: 'PATCH', body: payment.customerData })
      }
      const { data } = await request<{ id: string }>(`/quotes/${encodeURIComponent(id)}/convert`, {
        method: 'POST',
        body: {
          operationKey: convertKey.current,
          paymentMethod: payment.method,
          paymentTerms: payment.terms.trim(),
          ...(payment.billing ? { requiresBilling: true } : {}),
          ...(payment.parts.length ? { paymentParts: payloadParts(payment.parts) } : {}),
          ...(payment.transferEntityId ? { transferEntityId: payment.transferEntityId } : {}),
          ...(payment.creditAmount ? { creditAmount: payment.creditAmount } : {}),
        },
      })
      navigate({ name: 'order', id: data.id })
    } catch (err) {
      // Lost answer: keep the key; the retry returns the same order.
      if (!(err instanceof ApiError && (err.status === 0 || err.status >= 500))) convertKey.current = null
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  })

  const cancel = () => once(async () => {
    if (!id) return
    try {
      await request(`/quotes/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
      reload()
    } catch (err) {
      setError(describeError(err))
    }
  })
  // Billing needs the customer's NIT / ID and e-mail (asked in the dialog).
  const customerNeedsData = !quote?.customer?.taxId?.trim() || !quote?.customer?.email?.trim()
  const billingDataMissing = Boolean(converting?.billing && customerNeedsData && (!converting.taxId.trim() || !converting.email.trim()))
  // «Contado – efectivo y transferencia»: a free split that must add up to the
  // total (the API checks it again). In cents, never with float sums.
  const toCents = (value: string) => {
    const text = parseMoney(value)
    return /^\d{1,12}(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : null
  }
  const totalCents = Math.round(Number(quote?.total ?? 0) * 100)
  // Saldo a favor of the customer (from returns): may pay part or all of it.
  const customerCredit = useLoad<{ available: string }>(converting && quote ? `/customers/${encodeURIComponent(quote.customerId)}/credit` : null)
  const availableCents = Math.round(Number(customerCredit.data?.available ?? 0) * 100)
  const creditText = converting?.credit.trim() ?? ''
  const creditCents = creditText ? toCents(creditText) : 0
  const creditProblem =
    creditCents === null
      ? 'escribe el saldo a favor a usar en pesos'
      : creditCents > availableCents
        ? `el cliente tiene ${formatMoney(availableCents / 100)} de saldo a favor`
        : creditCents > totalCents
          ? 'el saldo a favor usado no puede superar el total'
          : null
  // What is left to pay after the saldo a favor.
  const restCents = totalCents - (creditCents ?? 0)
  const mixed = converting?.method === 'MIXED'
  const later = converting?.method === 'PARTIAL' || converting?.method === 'CREDIT'
  const parts = (mixed || later) && (restCents > 0 || converting.parts.some((p) => p.amount.trim())) ? converting.parts : []
  const splitProblem = checkParts(parts, restCents, mixed).problem
  const needsEntity = converting?.method === 'TRANSFER' && restCents > 0
  const transferEntities = useLoad<TransferEntity[]>(needsEntity || parts.some((part) => part.medium === 'TRANSFER') ? '/transfer-entities' : null)
  const convertProblem = creditProblem ?? splitProblem ?? (needsEntity && !converting?.entity ? 'selecciona dónde se recibió la transferencia' : null)
  const entityField = converting && needsEntity ? (
    <Field label={ENTITY_QUESTION} hint={transferEntities.error ?? 'La entidad de Solaluminios que recibió el dinero (no la del cliente).'}>
      <select required value={converting.entity} disabled={busy} onChange={(e) => setConverting({ ...converting, entity: e.target.value })}>
        <option value="">{ENTITY_PLACEHOLDER}</option>
        {(transferEntities.data ?? []).map((entity) => (
          <option key={entity.id} value={entity.id}>{entity.name}</option>
        ))}
      </select>
    </Field>
  ) : null
  const incompleteLine = lines.find((line) => !line.catalog.referenceId || !line.catalog.finishId || !(Number.isInteger(Number(line.quantity)) && Number(line.quantity) > 0))
  // Discounts per line or one global, never both.
  const discountedLine = lines.find((line) => Number(decimal(line.discountPercent || '0')) > 0)
  const bothDiscounts = discountedLine !== undefined && Number(globalValue) > 0
  // What is missing to save, shown next to the button (a tooltip is not
  // visible on phones).
  const blocker = !customerId
    ? 'Elige el cliente.'
    : incompleteLine
      ? `Completa el renglón ${drafts.indexOf(incompleteLine) + 1}: referencia, color y cantidad.`
    : bothDiscounts
      ? `El renglón ${drafts.indexOf(discountedLine) + 1} ya tiene descuento: no se combina con el global. Deja uno de los dos.`
    : !discountsValid
        ? 'Revisa el descuento de los renglones marcados.'
        : !lengthsValid
          ? 'Revisa la medida de los renglones marcados.'
        : !servicesValid
          ? 'Revisa los valores de ensamble e instalación.'
        : !globalValid
          ? 'El descuento global debe ser 0 o estar entre 0,1 y 100.'
          : !manualValid
            ? 'Completa el precio manual y su justificación.'
            : unpricedLine >= 0
              ? `El renglón ${drafts.indexOf(lines[unpricedLine]) + 1} no tiene precio: usa precio manual o espera a que administración lo fije.`
            : needsApprover && !approverId
              ? 'Elige el administrador que autoriza.'
              : null

  return (
    <>
      <PageHeader
        eyebrow="Ventas · Cotización"
        title={quote ? quote.number : 'Nueva cotización'}
        description="Elige referencia, acabado y cantidad: el precio de venta lo habilita administración (si hay de China y Nacional, se vende al más caro). Guardar una cotización no reserva ni descuenta inventario. Los precios se calculan en el servidor y se conservan con sus condiciones."
        actions={
          <>
            {quote && (isAdmin || !unauthorisedSaved) ? <DownloadPdfButton path={`/quotes/${encodeURIComponent(quote.id)}/pdf`} fallbackName={quote.number} /> : null}
            <button type="button" className="button button-secondary" onClick={() => navigate({ name: 'sales' })}>
              Volver a ventas
            </button>
          </>
        }
      />
      {quote ? (
        <p className="doc-facts">
          <span>Modalidad: <strong>{SALE_TYPE_LABEL[quote.saleType ?? 'RETAIL']}{hasLabour(quote) ? ' · con mano de obra' : ''}</strong></span>
          <span>Forma de pago: <strong>{quote.paymentMethod ? paymentLabel(quote) : 'por definir (se elige al convertir en orden de venta)'}</strong></span>
          {isAdmin && quote.createdBy ? (
            <span>Creada por <strong>{quote.createdBy.name}</strong> · {formatDateTime(quote.createdAt)}</span>
          ) : null}
        </p>
      ) : null}
      {quote && unauthorisedSaved && !pendingPrice && quote.status === 'DRAFT' ? (
        <Notice kind="warning">
          La cotización tiene precios manuales sin autorizar: no se descarga en PDF ni se convierte en orden hasta que un administrador los apruebe.
        </Notice>
      ) : null}
      {quote ? <DiscountRequests quote={quote} onChanged={reload} /> : null}
      {quote && quote.status !== 'DRAFT' ? (
        <Notice kind="info">
          {quote.status === 'CONVERTED' && quote.order ? (
            <>
              Convertida en la orden{' '}
              <button type="button" className="link" onClick={() => navigate({ name: 'order', id: quote.order!.id })}>{quote.order.number}</button>.
            </>
          ) : (
            'Cotización cancelada.'
          )}
        </Notice>
      ) : null}

      <section className="card">
        <fieldset className="sale-type" disabled={!editable}>
          <legend>Modalidad</legend>
          {(['RETAIL', 'WINDOWS', 'OFFCUT'] as const).map((type) => (
            <label key={type} className={saleType === type ? 'sale-type-option selected' : 'sale-type-option'}>
              <input
                type="radio"
                name="sale-type"
                checked={saleType === type}
                onChange={() => {
                  setSaleType(type)
                  setDirty(true)
                  if (type !== 'WINDOWS' && (assembly.trim() || installation.trim())) {
                    const shown = (text: string) => (serviceValue(text) !== null ? formatMoney(Number(serviceValue(text))) : text.trim())
                    const removed = [assembly.trim() ? `ensamble (${shown(assembly)})` : null, installation.trim() ? `instalación (${shown(installation)})` : null].filter(Boolean).join(' e ')
                    setLabourCleared(`Se quitó ${removed}: en ${SALE_TYPE_LABEL[type]} no se cobra mano de obra.`)
                    setAssembly('')
                    setInstallation('')
                  } else {
                    setLabourCleared(null)
                  }
                }}
              />
              <span>
                <strong>{SALE_TYPE_LABEL[type]}</strong>
                <small>
                  {type === 'RETAIL'
                    ? 'Materiales y accesorios.'
                    : type === 'WINDOWS'
                      ? 'Materiales y accesorios, con ensamble e instalación si se cobran.'
                      : 'Pedazos encontrados sueltos: precio proporcional a la medida; no descuenta inventario.'}
                </small>
              </span>
            </label>
          ))}
        </fieldset>
        {labourCleared ? <Notice kind="warning">{labourCleared}</Notice> : null}
        <div className="form-grid">
          <Field label="Cliente" hint={editable ? 'Busca por nombre o NIT y elige uno de los resultados.' : undefined}>
            <CustomerPicker
              selected={customer}
              disabled={!editable}
              onSelect={(picked) => {
                setCustomer(picked)
                setDirty(true)
              }}
              // A NIT goes to its box; anything else is the name.
              onCreate={(text) => setNewCustomer(/^[\d.\s-]+$/.test(text) ? { name: '', taxId: text } : { name: text, taxId: '' })}
            />
          </Field>
          <Field label="Válida hasta">
            <input type="date" value={validUntil} disabled={!editable} onChange={(e) => { setValidUntil(e.target.value); setDirty(true) }} />
          </Field>
          <Field label="Notas">
            <input value={notes} disabled={!editable} maxLength={1000} onChange={(e) => { setNotes(e.target.value); setDirty(true) }} />
          </Field>
          <Field label="Forma de pago (opcional)" hint="Si es solo una consulta, déjala sin elegir: se pide al convertir en orden de venta.">
            <select value={paymentMethod} disabled={!editable} onChange={(e) => { setPaymentMethod(e.target.value as PaymentMethod | ''); setDirty(true) }}>
              <option value="">Por definir</option>
              {(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).filter((m) => m !== 'CASH_TRANSFER' || paymentMethod === m).map((method) => (
                <option key={method} value={method}>{PAYMENT_METHOD_LABEL[method]}</option>
              ))}
            </select>
          </Field>
          <Field label="Condiciones de pago" hint={paymentMethod ? PAYMENT_TERMS_HINT[paymentMethod] : 'Opcional.'}>
            <input value={paymentTerms} disabled={!editable} maxLength={300} onChange={(e) => { setPaymentTerms(e.target.value); setDirty(true) }} />
          </Field>
        </div>
        {editable ? (
          newCustomer ? (
            <div className="form-grid">
              <Field label="Nombre del cliente nuevo">
                <input value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} />
              </Field>
              <Field label="NIT (opcional)">
                <input value={newCustomer.taxId} onChange={(e) => setNewCustomer({ ...newCustomer, taxId: e.target.value })} />
              </Field>
              <div className="actions">
                <button type="button" className="button button-secondary" onClick={() => void createCustomer()}>Crear cliente</button>
                <button type="button" className="text-button" onClick={() => setNewCustomer(null)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <button type="button" className="text-button" onClick={() => setNewCustomer({ name: '', taxId: '' })}>+ Cliente nuevo</button>
          )
        ) : null}
      </section>

      {editable ? (
        <>
          {drafts.map((line, index) => (
            <LineEditor
              key={line.key}
              line={line}
              index={index}
              suppliers={suppliers.data ?? []}
              unitPrice={linePrice(line, prices[line.key] ?? null)}
              enabledPrice={prices[line.key] ?? null}
              authorisedBy={authorisedBy[line.key]}
              discountAuthorisation={discountApprovals[line.key]}
              myBranch={myBranch}
              saleType={saleType}
              onChange={update}
              onPrice={(price) => setPrices((current) => (current[line.key] === price ? current : { ...current, [line.key]: price }))}
              onRemove={index < drafts.length - 1 ? () => { setDirty(true); setDrafts((current) => withFreeLine(current.filter((item) => item.key !== line.key))) } : null}
            />
          ))}
          {windows ? (
            <section className="card labour">
              <h2 className="subtitle">Mano de obra (Ventanería)</h2>
              <p className="cell-sub">Valor total de cada servicio cotizado, sin IVA y sin descuentos. Déjalo vacío si no se cobra.</p>
              <div className="form-grid">
                <Field label="Ensamble" hint="Armar la ventana en el taller.">
                  <input inputMode="decimal" placeholder="Ej. 150.000" value={assembly} onChange={(e) => { setAssembly(e.target.value); setDirty(true); setLargeWarning(null) }} />
                  {assemblyValue === null ? <span className="field-error">{MONEY_HINT}</span> : null}
                </Field>
                <Field label="Instalación" hint="Instalar la ventana en la obra.">
                  <input inputMode="decimal" placeholder="Ej. 90.000" value={installation} onChange={(e) => { setInstallation(e.target.value); setDirty(true); setLargeWarning(null) }} />
                  {installationValue === null ? <span className="field-error">{MONEY_HINT}</span> : null}
                </Field>
              </div>
            </section>
          ) : null}
          <section className="card">
            <div className="form-grid">
              <Field
                label="Descuento global (%)"
                hint={
                  discountedLine
                    ? 'No aplica: ya hay descuento en un renglón. Se usa uno o el otro.'
                    : isAdmin
                    ? 'Sobre toda la cotización: después de los descuentos por renglón y antes del IVA.'
                    : `Sobre toda la cotización, antes del IVA. Hasta ${formatPercent(globalLimit)} lo aplicas tú; más requiere autorización de un administrador.`
                }
              >
                <input inputMode="decimal" value={globalDiscount} disabled={discountedLine !== undefined && !bothDiscounts} onChange={(e) => { setGlobalDiscount(e.target.value); setDirty(true) }} />
                {globalValid ? null : <span className="field-error">Escribe 0 o un porcentaje entre 0,1 y 100, p. ej. 2 o 2,5.</span>}
              </Field>
              {willRequest ? (
                <Field label="Motivo del descuento para el administrador (opcional)">
                  <input value={discountReason} maxLength={500} onChange={(e) => setDiscountReason(e.target.value)} />
                </Field>
              ) : null}
            </div>
            {!globalValid ? <p className="field-error">Usa 0 o un porcentaje entre 0,1 y 100, con hasta 2 decimales.</p> : null}
            {quote?.globalDiscountApprovedBy && approvedGlobal !== null && approvedGlobal > SELLER_GLOBAL_DISCOUNT_LIMIT && !approvalOutgrown ? (
              <p className="cell-sub">
                {quote.globalDiscountApprovedBy.name} autorizó hasta {formatPercent(approvedGlobal)} de descuento global mientras el valor de los materiales (sin IVA ni
                descuentos por renglón) no supere {formatMoney(quote.globalDiscountApprovedBase ?? 0)}.
              </p>
            ) : null}
            {approvalOutgrown && Number(globalValue) > SELLER_GLOBAL_DISCOUNT_LIMIT ? (
              <Notice kind="warning">
                {quote?.globalDiscountApprovedBy?.name ?? 'Un administrador'} autorizó {formatPercent(approvedGlobal ?? 0)} para un valor de materiales de hasta{' '}
                {formatMoney(quote?.globalDiscountApprovedBase ?? 0)}; con estos cambios es {formatMoney((draftBaseCents ?? 0) / 100)}. Ese descuento ya no cubre la
                cotización: hay que pedir la autorización de nuevo.
              </Notice>
            ) : null}
            {willRequest ? (
              <Notice kind="warning">
                Más de {formatPercent(globalLimit)} necesita autorización. La cotización se guarda con {formatPercent(appliedGlobal)} de descuento global y la
                solicitud de {formatPercent(globalValue)} le llega como tarea al administrador que elijas. Si la aprueba, el descuento se aplica solo.
              </Notice>
            ) : null}
            {needsApproval && pendingDiscount ? (
              <Notice kind="warning">
                Ya hay una solicitud pendiente de {formatPercent(pendingDiscount?.requestedPercent ?? 0)}. Espera la respuesta o cancélala para pedir otro porcentaje;
                al guardar se conserva {formatPercent(appliedGlobal)}.
              </Notice>
            ) : null}
          </section>
          {needsApprover ? (
            <section className="card">
              <div className="form-grid">
                <Field label="Administrador que autoriza" hint="Recibe la solicitud como tarea; solo esa persona puede responderla.">
                  <select value={approverId} onChange={(e) => setApproverId(e.target.value)}>
                    <option value="">Elige…</option>
                    {(approvers.data ?? []).map((admin) => (
                      <option key={admin.id} value={admin.id}>{admin.name}</option>
                    ))}
                  </select>
                </Field>
              </div>
              {willRequestPrice ? (
                <Notice kind="warning">
                  {pendingPrice
                    ? 'Cambiaste un precio manual que está en solicitud: al guardar se cancela la solicitud en curso (se pierde su avance) y se envía una nueva.'
                    : 'Hay precios manuales sin autorizar: al guardar, la solicitud le llega como tarea al administrador que elijas. Hasta que la apruebe no hay PDF ni orden de venta.'}
                </Notice>
              ) : null}
              {approvers.error ? <p className="field-error">{approvers.error}</p> : null}
            </section>
          ) : null}
          {draftTotals ? (
            <p className="quote-totals">
              {totalsParts(draftTotals)} · <strong>Total {formatMoney(draftTotals.total)}</strong>
            </p>
          ) : null}
        </>
      ) : null}

      {quote ? (
        <section className="card">
          <h2 className="subtitle">Condiciones guardadas</h2>
          <p className="field-hint">Valores con IVA. El desglose está en el total.</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th><th>Material</th><th className="num">Perfiles</th><th>Precio</th><th className="num">Valor unitario</th><th className="num">Desc.</th><th className="num">Valor total</th>
                </tr>
              </thead>
              <tbody>
                {quote.lines.map((line) => (
                  <tr key={line.id}>
                    <td data-label="#">{line.lineNo}</td>
                    <td data-label="Material">
                      {lineMaterial(line)} · {line.finishDescription ?? line.finishCode}
                      {isAdmin && restrictionText(line.origin, line.supplierName) ? <span className="cell-sub"> {restrictionText(line.origin, line.supplierName)}</span> : null}
                    </td>
                    <td className="num" data-label="Perfiles">{piecesText(line.quantity, line.lengthMeters)}</td>
                    <td data-label="Precio">
                      {line.manualPrice ? (
                        <>
                          Precio manual {line.manualApprovedBy ? `· autorizado por ${line.manualApprovedBy.name}` : '· sin autorizar'}
                          {line.priceReason ? <span className="cell-sub"> {line.priceReason}</span> : null}
                          {line.estimatedUnitCost ? <span className="cell-sub"> costo estimado {formatUnitCost(line.estimatedUnitCost)}</span> : null}
                        </>
                      ) : (
                        <>
                          {line.pricingMethod ? PRICING_LABEL[line.pricingMethod] : 'Precio configurado'}
                          {line.pricingPercent ? ` ${Number(line.pricingPercent)} %` : ''}
                          {line.costBasis ? <span className="cell-sub"> costo base {formatUnitCost(line.costBasis)}</span> : null}
                        </>
                      )}
                    </td>
                    <td className="num" data-label="Valor unitario">{formatMoney(unitWithTax(line.unitPrice, line.taxRatePercent, line.lengthMeters ? Number(line.lengthMeters) : null))}</td>
                    <td className="num" data-label="Desc.">
                      {Number(line.discountPercent) > 0 ? formatPercent(Number(line.discountPercent)) : '—'}
                      {line.discountApprovedBy ? <span className="cell-sub"> autorizado por {line.discountApprovedBy.name}</span> : null}
                    </td>
                    <td className="num" data-label="Valor total">{formatMoney(line.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="quote-totals">
            {totalsParts(quote)} · <strong>Total {formatMoney(quote.total)}</strong>
          </p>
          {Number(quote.globalDiscountAmount) > 0 ? (
            <p className="cell-sub">El total de cada renglón ya incluye su parte del descuento global de {formatPercent(quote.globalDiscountPercent)}.</p>
          ) : null}
        </section>
      ) : null}

      {error ? <Notice kind="error">{error}</Notice> : null}
      {largeWarning ? <Notice kind="warning">{largeWarning}</Notice> : null}
      {confirmReplace ? (
        <Notice kind="warning">
          <strong>La cotización tiene una solicitud de precio manual en curso.</strong> Si guardas estos cambios, esa solicitud se cancela y se pierde su avance
          {willRequestPrice ? '; se enviará una nueva al administrador elegido' : ''}.
          <span className="actions">
            <button type="button" className="button button-danger" disabled={busy || (willRequestPrice && !approverId)} onClick={() => void save(true)}>
              Sí, cancelar la solicitud y guardar
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={() => setConfirmReplace(false)}>Volver</button>
          </span>
        </Notice>
      ) : null}
      {editable ? (
        <div className="actions">
          <button
            type="button"
            className="button"
            disabled={busy || blocker !== null}
            title={blocker ?? undefined}
            onClick={() => void save()}
          >
            {busy ? 'Guardando…' : needsApprover ? 'Guardar y solicitar autorización' : id ? 'Guardar cambios' : 'Guardar cotización'}
          </button>
          {blocker && !busy ? <span className="cell-sub save-blocker">Para guardar: {blocker}</span> : null}
          {id && quote?.status === 'DRAFT' ? (
            <>
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || dirty || pendingRequest !== null || unauthorisedSaved}
                title={
                  dirty
                    ? 'Guarda los cambios antes de convertir'
                    : pendingRequest
                      ? 'Hay una solicitud pendiente de autorización'
                      : unauthorisedSaved
                        ? 'Hay precios manuales sin autorizar'
                        : undefined
                }
                onClick={() =>
                  setConverting({
                    method: quote?.paymentMethod === 'CASH_TRANSFER' ? 'MIXED' : quote?.paymentMethod ?? '',
                    terms: quote?.paymentTerms ?? paymentTerms,
                    billing: false,
                    taxId: quote?.customer?.taxId ?? '',
                    email: quote?.customer?.email ?? '',
                    parts: quote?.paymentMethod === 'MIXED' || quote?.paymentMethod === 'CASH_TRANSFER' ? [newPart()] : [],
                    entity: '',
                    credit: '',
                  })
                }
              >
                Convertir en orden de venta
              </button>
              <button type="button" className="text-button danger" disabled={busy} onClick={() => void cancel()}>Cancelar cotización</button>
            </>
          ) : null}
          {converting ? (
            <div className="confirm convert-payment" role="dialog" aria-label="Forma de pago de la orden de venta">
              <p>
                <strong>¿Cómo va a pagar el cliente?</strong> Es obligatorio para la orden de venta y queda también en la cotización.
              </p>
              <div className="form-grid">
                <Field label="Forma de pago">
                  <select value={converting.method} disabled={busy} onChange={(e) => setConverting({ ...converting, method: e.target.value as PaymentMethod | '', parts: e.target.value === 'MIXED' ? [newPart()] : [], entity: '' })}>
                    <option value="">Elige…</option>
                    {(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).filter((m) => m !== 'CASH_TRANSFER').map((method) => (
                      <option key={method} value={method}>{PAYMENT_METHOD_LABEL[method]}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Condiciones de pago" hint={converting.method ? PAYMENT_TERMS_HINT[converting.method] : 'Opcional.'}>
                  <input value={converting.terms} disabled={busy} maxLength={300} onChange={(e) => setConverting({ ...converting, terms: e.target.value })} />
                </Field>
              </div>
              {availableCents > 0 ? (
                <div className="payment-split">
                  <div className="form-grid">
                    <Field
                      label="Usar saldo a favor (opcional)"
                      hint={`El cliente tiene ${formatMoney(availableCents / 100)} de saldo a favor por devoluciones. Lo que uses se resta de lo que paga.`}
                    >
                      <input
                        inputMode="decimal"
                        placeholder="0"
                        value={converting.credit}
                        disabled={busy}
                        onChange={(e) => setConverting({ ...converting, credit: e.target.value })}
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => setConverting({ ...converting, credit: String(Math.min(availableCents, totalCents) / 100) })}
                  >
                    Usar {formatMoney(Math.min(availableCents, totalCents) / 100)}
                  </button>
                  {creditCents && creditProblem === null ? (
                    <p className="field-hint" aria-live="polite">
                      Queda por pagar <strong>{formatMoney(restCents / 100)}</strong>
                      {restCents === 0 ? ': el saldo a favor cubre todo.' : '.'}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {restCents <= 0 && converting.method && !parts.some((p) => p.amount.trim()) ? (
                <p className="field-hint">El saldo a favor cubre el total.</p>
              ) : mixed || later ? (
                <>
                  {parts.length > 0 && <PaymentParts parts={parts} due={restCents} exact={mixed} busy={busy}
                    entities={transferEntities.data ?? []} onChange={(parts) => setConverting({ ...converting, parts })} />}
                  {transferEntities.error && <p className="field-hint">{transferEntities.error}</p>}
                  {later && (
                    <button type="button" className="text-button" disabled={busy} onClick={() => setConverting({ ...converting, parts: parts.length ? [] : [newPart()] })}>
                      {parts.length ? 'Quitar abono inicial' : '+ Registrar abono de hoy'}
                    </button>
                  )}
                  {later && <p className="field-hint">Puedes registrar otros abonos desde la orden, con su fecha y observación.</p>}
                </>
              ) : converting.method === 'CASH' || converting.method === 'TRANSFER' ? (
                <>
                  {converting.method === 'TRANSFER' ? <div className="form-grid">{entityField}</div> : null}
                  <p className="field-hint">
                    Se registra el pago {creditCents ? 'de lo que queda' : 'completo'}, {formatMoney(restCents / 100)}, en {converting.method === 'CASH' ? 'efectivo' : 'transferencia'}, con fecha de hoy. Si solo recibió una parte, elige «Abono».
                  </p>
                </>
              ) : null}
              <label className="check billing-check">
                <input type="checkbox" checked={converting.billing} disabled={busy} onChange={(e) => setConverting({ ...converting, billing: e.target.checked })} />
                <span>Requiere facturación</span>
              </label>
              {converting.billing ? (
                customerNeedsData ? (
                  <>
                    <p className="field-hint">Le llega a facturación como tarea, con el PDF de la orden. Para facturar, el cliente necesita NIT o cédula y correo; se guardan en el cliente.</p>
                    <div className="form-grid">
                      <Field label="NIT o cédula">
                        <input value={converting.taxId} maxLength={30} disabled={busy} onChange={(e) => setConverting({ ...converting, taxId: e.target.value })} />
                      </Field>
                      <Field label="Correo para la factura">
                        <input type="email" value={converting.email} maxLength={150} disabled={busy} onChange={(e) => setConverting({ ...converting, email: e.target.value })} />
                      </Field>
                    </div>
                  </>
                ) : (
                  <p className="field-hint">Le llega a facturación como tarea, con el PDF de la orden (NIT {quote?.customer?.taxId} · {quote?.customer?.email}).</p>
                )
              ) : null}
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  disabled={busy || !converting.method || billingDataMissing || convertProblem !== null}
                  title={convertProblem ? `Para convertir: ${convertProblem}` : undefined}
                  onClick={() =>
                    converting.method &&
                    void convert({
                      method: converting.method,
                      terms: converting.terms,
                      billing: converting.billing,
                      customerData: converting.billing && customerNeedsData ? { taxId: converting.taxId.trim(), email: converting.email.trim() } : null,
                      parts,
                      transferEntityId: needsEntity ? converting.entity : null,
                      creditAmount: creditCents ? String(creditCents / 100) : null,
                    })
                  }
                >
                  {busy ? 'Convirtiendo…' : 'Convertir en orden de venta'}
                </button>
                {convertProblem && !busy ? <span className="cell-sub save-blocker">Para convertir: {convertProblem}</span> : null}
                <button type="button" className="text-button" disabled={busy} onClick={() => setConverting(null)}>Volver</button>
                {!converting.method ? (
                  <span className="cell-sub">Para convertir: elige la forma de pago.</span>
                ) : billingDataMissing ? (
                  <span className="cell-sub">Para facturar: escribe el NIT o cédula y el correo del cliente.</span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
