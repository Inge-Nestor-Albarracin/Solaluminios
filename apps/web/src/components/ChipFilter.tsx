import { Field } from './ui'

// Value of the `chipless` parameter of the API: '' all, 'true' without a chip
// (loaded as SC-…), 'false' with a chip.
export type ChipFilterValue = '' | 'true' | 'false'

export function ChipFilter({ value, onChange }: { value: ChipFilterValue; onChange: (value: ChipFilterValue) => void }) {
  return (
    <Field label="Chip">
      <select value={value} onChange={(e) => onChange(e.target.value as ChipFilterValue)}>
        <option value="">Todos</option>
        <option value="false">Con chip</option>
        <option value="true">Sin chip</option>
      </select>
    </Field>
  )
}
