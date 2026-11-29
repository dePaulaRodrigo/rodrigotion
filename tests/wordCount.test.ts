import { describe, expect, it } from 'vitest'
import { countWords, wordsIn } from '@shared/wordCount'

describe('word count', () => {
  it('counts words in English and Portuguese, with apostrophes and hyphens', () => {
    expect(wordsIn("I don't know — é bem-vindo, 2 cafés!")).toBe(7)
    expect(wordsIn('   ')).toBe(0)
  })

  it('counts text in blocks, nested blocks, links and tables, not databases', () => {
    const t = (text: string) => ({ type: 'text', text, styles: {} })
    const blocks = [
      { type: 'heading', content: [t('Present Perfect')], children: [] },
      { type: 'paragraph', content: [t('Have you '), t('ever'), { type: 'link', href: 'x', content: [t(' been there?')] }], children: [{ type: 'bulletListItem', content: [t('Yes, I have.')], children: [] }] },
      { type: 'table', content: { type: 'tableContent', rows: [{ cells: [[t('one two')], { type: 'tableCell', content: [t('three')] }] }] }, children: [] },
      { type: 'database', props: { databaseId: 'x' }, children: [] }
    ]
    expect(countWords(blocks)).toBe(2 + 5 + 3 + 3)
    // One word written in two styles is one word.
    expect(countWords([{ type: 'paragraph', content: [{ type: 'text', text: 'wo', styles: { bold: true } }, t('rd')], children: [] }])).toBe(1)
  })
})
