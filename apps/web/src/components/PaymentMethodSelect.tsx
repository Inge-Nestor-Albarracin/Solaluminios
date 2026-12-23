import { ENTITY_UNKNOWN, PAYMENT_MEDIUM_LABEL, type PaymentMedium, type TransferEntity } from '../lib/commerce'

// With what the customer pays, in one list (user, 23/12/2026): cash, each
// account that receives transfers by its name, and Redeban. A transfer keeps
// being a medium plus its account for the API and the reports.
export function PaymentMethodSelect({ medium, entity, entities, saved, credit, disabled, onChange }: {
  medium: PaymentMedium
  entity: string
  // null: still loading (said in the list, so nobody thinks they do not exist).
  entities: TransferEntity[] | null
  // Account of the payment being corrected: offered even if it is no longer used.
  saved?: TransferEntity | null
  // The customer has saldo a favor (or this payment already used it).
  credit: boolean
  disabled: boolean
  onChange: (medium: PaymentMedium, entity: string) => void
}) {
  const listed = entities ?? []
  const accounts = saved && !listed.some((item) => item.id === saved.id) ? [...listed, { ...saved, name: entities ? `${saved.name} (histórica)` : saved.name }] : listed
  return (
    <select
      value={medium === 'TRANSFER' ? `TRANSFER:${entity}` : medium}
      disabled={disabled}
      onChange={(e) => {
        const [next, account = ''] = e.target.value.split(':')
        onChange(next as PaymentMedium, account)
      }}
    >
      <option value="CASH">{PAYMENT_MEDIUM_LABEL.CASH}</option>
      {accounts.map((item) => <option key={item.id} value={`TRANSFER:${item.id}`}>{item.name}</option>)}
      {/* Recorded before the account was asked, or the list is still loading. */}
      {medium === 'TRANSFER' && !accounts.some((item) => item.id === entity) ? (
        <option value={`TRANSFER:${entity}`}>{PAYMENT_MEDIUM_LABEL.TRANSFER} · {ENTITY_UNKNOWN}</option>
      ) : null}
      {entities ? null : <option value="" disabled>Cargando cuentas…</option>}
      <option value="REDEBAN">{PAYMENT_MEDIUM_LABEL.REDEBAN}</option>
      {credit ? <option value="CREDIT_BALANCE">{PAYMENT_MEDIUM_LABEL.CREDIT_BALANCE}</option> : null}
    </select>
  )
}
