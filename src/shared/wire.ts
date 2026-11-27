// How requests and answers travel between a browser tab and the app (as JSON).
// JSON has no bytes, so a Uint8Array (an uploaded image, an imported file)
// travels as { "$bytes": "<base64>" }.

const KEY = '$bytes'

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function fromBase64(text: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'))
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export function encodeWire(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v instanceof Uint8Array) return { [KEY]: toBase64(v) }
    // Buffers (main process) turn into {type:'Buffer', data:[…]} before the replacer sees them.
    if (v && typeof v === 'object' && (v as { type?: unknown }).type === 'Buffer' && Array.isArray((v as { data?: unknown }).data)) {
      return { [KEY]: toBase64(new Uint8Array((v as { data: number[] }).data)) }
    }
    return v
  })
}

export function decodeWire<T = unknown>(text: string): T {
  return JSON.parse(text, (_key, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Record<string, unknown>)[KEY] === 'string' && Object.keys(v).length === 1) {
      return fromBase64((v as Record<string, string>)[KEY])
    }
    return v
  }) as T
}
