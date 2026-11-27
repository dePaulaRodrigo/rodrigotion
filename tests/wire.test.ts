import { describe, expect, it } from 'vitest'
import { decodeWire, encodeWire } from '../src/shared/wire'

describe('browser tab wire format', () => {
  it('carries bytes inside JSON and back', () => {
    const data = new Uint8Array(70_000).map((_, i) => i % 251)
    const back = decodeWire<[string, { name: string; data: Uint8Array }[]]>(encodeWire(['x', [{ name: 'a.png', data }]]))
    expect(back[0]).toBe('x')
    expect(back[1][0].data).toBeInstanceOf(Uint8Array)
    expect([...back[1][0].data]).toEqual([...data])
  })

  it('carries Node buffers as bytes too', () => {
    const back = decodeWire<{ b: Uint8Array }>(encodeWire({ b: Buffer.from('hi') }))
    expect(new TextDecoder().decode(back.b)).toBe('hi')
  })

  it('leaves ordinary objects alone', () => {
    const value = { $bytes: 1, other: [1, 'two', null], nested: { $bytes: 'x', more: true } }
    expect(decodeWire(encodeWire(value))).toEqual(value)
  })
})
