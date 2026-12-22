export interface PickerOption {
  id: string
  // Shown in the box and in the list.
  label: string
  // Typing the start of it puts the option first («38» → 386).
  code?: string
  // Other words that find it (supplier's code, brand…), not shown.
  search?: string
}

// Lower case without accents: «jamba» finds «JAMBÁ».
export const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

// Options with every typed word; first the exact code, then the codes that
// start with the text, then the rest in their order.
export function searchOptions(options: PickerOption[], text: string): PickerOption[] {
  const term = fold(text.trim())
  if (!term) return options
  const words = term.split(/\s+/)
  const rank = (option: PickerOption) => {
    const code = fold(option.code ?? '')
    return code === term ? 0 : code.startsWith(term) ? 1 : 2
  }
  return options
    .filter((option) => {
      const all = fold(`${option.label} ${option.code ?? ''} ${option.search ?? ''}`)
      return words.every((word) => all.includes(word))
    })
    .map((option, index) => ({ option, index, rank: rank(option) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ option }) => option)
}
