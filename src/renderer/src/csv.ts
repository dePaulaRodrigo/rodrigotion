// CSV reading and column-type guessing for imports (no window or editor needed, so it can be tested).

/** A CSV becomes a simple table; the first row is the header. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}


export type Guess = 'checkbox' | 'number' | 'date' | 'url' | 'select' | 'multiSelect' | 'text'

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** "November 25, 2026", "2026-11-25", "25/11/2026" (Brazilian order) → "2026-11-25". */
export function parseDate(text: string): string | null {
  const t = text.trim()
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = t.match(/^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/)
  if (m) {
    const month = MONTHS.findIndex((x) => x.startsWith(m![1].toLowerCase().slice(0, 3)))
    if (month >= 0) return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`
  }
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

/** Guesses a column's property type from its values, as Notion's CSV import does. */
export function guessType(values: string[]): Guess {
  const filled = values.map((v) => v.trim()).filter(Boolean)
  if (filled.length === 0) return 'text'
  if (filled.every((v) => /^(yes|no|true|false)$/i.test(v))) return 'checkbox'
  if (filled.every((v) => /^-?\d+([.,]\d+)?%?$/.test(v))) return 'number'
  if (filled.every((v) => parseDate(v) !== null)) return 'date'
  if (filled.every((v) => /^https?:\/\/\S+$/i.test(v))) return 'url'
  const long = filled.some((v) => v.length > 60)
  if (long) return 'text'
  const parts = filled.flatMap((v) => v.split(/,\s*/))
  const distinct = new Set(parts.map((p) => p.toLowerCase()))
  // Choices are values that repeat: a column where every value is different is text.
  const repeats = distinct.size < parts.length && distinct.size <= Math.max(3, parts.length * 0.6)
  if (filled.some((v) => v.includes(', ')) && repeats) return 'multiSelect'
  if (repeats) return 'select'
  return 'text'
}

