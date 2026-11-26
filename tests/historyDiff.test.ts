import { describe, expect, it } from 'vitest'
import { diffVersions, wordDiff } from '../src/renderer/src/historyDiff'

const doc = (...lines: [string, string][]) =>
  JSON.stringify(lines.map(([id, text]) => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] })))

describe('history diff', () => {
  it('marks added and removed words', () => {
    expect(wordDiff('What did you eat', 'What did you cook today')).toEqual([
      { text: 'What did you ', kind: 'same' },
      { text: 'eat', kind: 'removed' },
      { text: 'cook today', kind: 'added' }
    ])
  })

  it('marks added, removed and changed blocks', () => {
    const lines = diffVersions(doc(['a', 'one'], ['b', 'two']), doc(['a', 'one!'], ['c', 'three']))
    expect(lines.map((l) => [l.block.id, l.status])).toEqual([
      ['a', 'changed'],
      ['b', 'removed'],
      ['c', 'added']
    ])
  })
})
