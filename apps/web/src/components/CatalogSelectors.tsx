import { useEffect, useState } from 'react'
import type { Family, Finish, Reference } from '../api/types'
import { finishLabel, referenceLabel } from '../lib/format'
import type { CatalogValue } from '../lib/forms'
import { useLoad } from '../lib/useLoad'
import { SearchPicker } from './SearchPicker'
import { Field } from './ui'

export interface CatalogLabels {
  family: string
  reference: string
  finish: string
}

// Family only filters the reference list. Changing it clears the reference.
// In "filter" mode every level accepts "Todas"; in "form" mode only active
// records are offered for new registrations. With `requireFamily` (bundle
// registration) the reference stays locked until a family is chosen, and
// then lists only that family's references.

// Natural order: «744 …» before «3831 …», «386» before «3809».
const natural = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true })
// Lower case without accents, to search families («kim» finds «KIMBAYA»).
const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export function CatalogSelectors({
  value,
  onChange,
  mode,
  showReference = true,
  showFinish = true,
  requireFamily = false,
  searchFamily = requireFamily,
  disabled,
  accessories = 'exclude',
  onDescribe,
}: {
  value: CatalogValue
  onChange: (value: CatalogValue) => void
  mode: 'form' | 'filter'
  showReference?: boolean
  showFinish?: boolean
  requireFamily?: boolean
  // A text box above the family list narrows it by the typed characters
  // (name or code, without accents). Only the family; optional unless
  // requireFamily. On by default with requireFamily (bundle registration).
  searchFamily?: boolean
  disabled?: boolean
  // Accessory families and references: left out (default: bundles, lots,
  // purchases of profiles…), offered with the profiles (quotes) or alone
  // (counter sales of Accesorios).
  accessories?: 'exclude' | 'include' | 'only'
  // Receives readable labels of the current selection.
  onDescribe?: (labels: CatalogLabels) => void
}) {
  const families = useLoad<Family[]>('/catalog/families')
  const familyMissing = requireFamily && !value.familyId
  const references = useLoad<Reference[]>(
    showReference && !familyMissing
      ? `/catalog/references${value.familyId ? `?familyId=${encodeURIComponent(value.familyId)}` : ''}`
      : null,
  )
  const finishes = useLoad<Finish[]>(showFinish ? '/catalog/finishes' : null)

  const onlyActive = <T extends { active: boolean }>(list: T[] | null) =>
    (list ?? []).filter((item) => mode === 'filter' || item.active)

  // Accessories are catalog only for now (no colour, no bundles nor sales):
  // their families and references are not offered here. Until the families
  // arrive, no reference is listed (it could be an accessory).
  const accessoryFamilies = new Set((families.data ?? []).filter((f) => f.kind === 'ACCESSORY').map((f) => f.id))
  const kindShown = (isAccessory: boolean) => accessories === 'include' || (accessories === 'only' ? isAccessory : !isAccessory)
  const profileReferences = families.data
    ? onlyActive(references.data).filter((r) => kindShown(r.familyId !== null && accessoryFamilies.has(r.familyId)))
    : []
  const referenceOptions = requireFamily ? profileReferences.sort((a, b) => natural(a.code, b.code)) : profileReferences
  // Colours of accessories only (Anolok, N/A): once an accessory (or its
  // family) is chosen, or where only accessories are sold.
  const forAccessory = ({ referenceId, familyId }: CatalogValue) =>
    accessories === 'only' ||
    (mode === 'filter' && accessories === 'include') ||
    (accessories === 'include' && accessoryFamilies.has((referenceId ? references.data?.find((r) => r.id === referenceId)?.familyId : familyId) ?? ''))
  const finishOptions = onlyActive(finishes.data).filter((f) => !f.accessoriesOnly || forAccessory(value))
  // A colour of accessories does not stay when the choice becomes a profile.
  const change = (next: CatalogValue) =>
    onChange(!forAccessory(next) && finishes.data?.find((f) => f.id === next.finishId)?.accessoriesOnly ? { ...next, finishId: '' } : next)
  const profileFamilies = onlyActive(families.data).filter((f) => kindShown(f.kind === 'ACCESSORY'))
  const familyOptions = requireFamily || searchFamily ? profileFamilies.sort((a, b) => natural(a.name, b.name)) : profileFamilies

  // searchFamily: a text box narrows the family list (name or code); empty,
  // every family. The chosen family stays listed while it does not match.
  const [familySearch, setFamilySearch] = useState('')
  const familyTerm = fold(familySearch.trim())
  const familyMatches = familyTerm ? familyOptions.filter((f) => fold(`${f.name} ${f.code}`).includes(familyTerm)) : familyOptions
  const shownFamilies =
    familyTerm && value.familyId && !familyMatches.some((f) => f.id === value.familyId)
      ? [...familyOptions.filter((f) => f.id === value.familyId), ...familyMatches]
      : familyMatches

  const family = families.data?.find((f) => f.id === value.familyId)
  const reference = references.data?.find((r) => r.id === value.referenceId)
  const finish = finishes.data?.find((f) => f.id === value.finishId)
  const familyText = family ? `${family.code} — ${family.name}` : ''
  const isAccessory = (r: Reference) => r.familyId !== null && accessoryFamilies.has(r.familyId)
  const referenceText = reference ? referenceLabel(reference, isAccessory(reference)) : ''
  const finishText = finish ? finishLabel(finish) : ''
  useEffect(() => {
    onDescribe?.({ family: familyText, reference: referenceText, finish: finishText })
  }, [familyText, referenceText, finishText, onDescribe])

  const familySelect = (
    <select
      value={value.familyId}
      required={requireFamily}
      aria-label={searchFamily ? 'Familia' : undefined}
      disabled={disabled || families.loading}
      onChange={(e) => change({ ...value, familyId: e.target.value, referenceId: '' })}
    >
      <option value="">
        {searchFamily && familyTerm
          ? familyMatches.length === 0
            ? `Ninguna familia coincide con «${familySearch.trim()}»`
            : `${requireFamily ? 'Selecciona' : 'Elige'} una familia (${familyMatches.length} ${familyMatches.length === 1 ? 'coincide' : 'coinciden'})`
          : requireFamily
            ? 'Selecciona una familia'
            : mode === 'form'
              ? 'Todas las familias'
              : 'Todas'}
      </option>
      {shownFamilies.map((family) => (
        <option key={family.id} value={family.id}>
          {requireFamily || searchFamily
            ? `${family.name}${family.activeReferences !== undefined ? ` (${family.activeReferences})` : ''}`
            : `${family.code} — ${family.name}`}
          {family.active ? '' : ' (inactiva)'}
        </option>
      ))}
    </select>
  )

  return (
    <>
      {searchFamily ? (
        <div className="field">
          <span className="field-label">
            Familia {requireFamily ? <span className="required-mark">*</span> : null}
          </span>
          <label className="field-sublabel">
            <span>Buscar por nombre o código</span>
            <input
              value={familySearch}
              disabled={disabled}
              autoComplete="off"
              placeholder="Ej. Kim, 744 o puerta"
              onChange={(e) => setFamilySearch(e.target.value)}
            />
          </label>
          {familySelect}
          <span className="field-hint">
            {requireFamily
              ? 'Elige primero la familia: la referencia muestra solo las de esa familia.'
              : 'Escribe para filtrar la lista de familias. Opcional: la familia filtra las referencias.'}
          </span>
          {families.error ? <span className="field-error">{families.error}</span> : null}
        </div>
      ) : (
      <Field
        label="Familia"
        hint={mode === 'form' ? 'Opcional: filtra la lista de referencias.' : undefined}
      >
        {familySelect}
        {families.error ? <span className="field-error">{families.error}</span> : null}
      </Field>
      )}

      {showReference ? (
        <Field label="Referencia">
          <SearchPicker
            label="Referencia"
            value={value.referenceId}
            required={mode === 'form'}
            disabled={disabled || familyMissing || references.loading}
            onChange={(referenceId) => change({ ...value, referenceId })}
            placeholder={
              familyMissing
                ? 'Elige primero la familia'
                : references.loading
                  ? 'Cargando…'
                  : mode === 'form'
                    ? referenceOptions.length
                      ? 'Escribe código o nombre'
                      : 'Sin referencias disponibles'
                    : 'Todas: escribe código o nombre'
            }
            options={referenceOptions.map((reference) => ({
              id: reference.id,
              code: reference.code,
              label: `${referenceLabel(reference, isAccessory(reference))}${reference.active ? '' : ' (inactiva)'}`,
              search: `${reference.supplierCode ?? ''} ${reference.brand ?? ''}`,
            }))}
          />
          {references.error ? <span className="field-error">{references.error}</span> : null}
          {reference?.familyHint ? <span className="field-hint">También aparece en: {reference.familyHint}.</span> : null}
        </Field>
      ) : null}

      {showFinish ? (
        <Field label="Acabado (color)">
          <select
            value={value.finishId}
            required={mode === 'form'}
            disabled={disabled || finishes.loading}
            onChange={(e) => onChange({ ...value, finishId: e.target.value })}
          >
            <option value="">{mode === 'form' ? 'Selecciona un acabado' : 'Todos'}</option>
            {finishOptions.map((finish) => (
              <option key={finish.id} value={finish.id}>
                {finishLabel(finish)}
                {finish.active ? '' : ' (inactivo)'}
              </option>
            ))}
          </select>
          {finishes.error ? <span className="field-error">{finishes.error}</span> : null}
        </Field>
      ) : null}
    </>
  )
}
