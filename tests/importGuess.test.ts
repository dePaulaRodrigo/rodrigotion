import { describe, expect, it } from 'vitest'
import { guessType, parseDate } from '../src/renderer/src/csv'

describe('CSV column types', () => {
  it('guesses like Notion', () => {
    expect(guessType(['Yes', 'No', ''])).toBe('checkbox')
    expect(guessType(['12', '3.5', ''])).toBe('number')
    expect(guessType(['November 25, 2026', '2026-01-02'])).toBe('date')
    expect(guessType(['A2', 'B1', 'A2'])).toBe('select')
    expect(guessType(['Grammar, Vocabulary', 'Grammar'])).toBe('multiSelect')
    expect(guessType(['pão, de forma', 'ovos'])).toBe('text')
    expect(guessType(['https://a.com', 'https://b.com'])).toBe('url')
  })
  it('reads dates', () => {
    expect(parseDate('November 5, 2026')).toBe('2026-11-05')
    expect(parseDate('25/11/2026')).toBe('2026-11-25')
    expect(parseDate('soon')).toBeNull()
  })
})
