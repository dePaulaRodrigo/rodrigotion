// Crop an image to a ready-made shape: A4 landscape or portrait (the paper's
// proportions, 297 × 210, not its size), a square or a circle. The frame can
// be moved by dragging it and resized from its corner or with the mouse wheel.
// The result is a new image file; the page then shows it instead (Ctrl+Z or
// the page history bring the old one back).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export type CropShape = 'a4-landscape' | 'a4-portrait' | 'square' | 'circle'

export const CROP_SHAPES: { value: CropShape; label: string; ratio: number }[] = [
  { value: 'a4-landscape', label: 'A4 landscape', ratio: 297 / 210 },
  { value: 'a4-portrait', label: 'A4 portrait', ratio: 210 / 297 },
  { value: 'square', label: 'Square', ratio: 1 },
  { value: 'circle', label: 'Circle', ratio: 1 }
]

interface Frame {
  x: number
  y: number
  w: number
  h: number
}

interface Props {
  src: string
  shape: CropShape
  onCancel: () => void
  /** The cropped picture, and its file extension. */
  onDone: (data: Uint8Array, ext: 'png' | 'jpg', shape: CropShape) => void
  onError: (message: string) => void
}

const MAX_W = (): number => Math.min(window.innerWidth * 0.8, 900)
const MAX_H = (): number => window.innerHeight * 0.62

/** The biggest frame of this shape that fits the picture, centred. */
function fullFrame(w: number, h: number, ratio: number): Frame {
  const fw = w / h > ratio ? h * ratio : w
  const fh = fw / ratio
  return { x: (w - fw) / 2, y: (h - fh) / 2, w: fw, h: fh }
}

export function CropDialog({ src, shape: initialShape, onCancel, onDone, onError }: Props): React.JSX.Element {
  const [shape, setShape] = useState<CropShape>(initialShape)
  const ratio = CROP_SHAPES.find((s) => s.value === shape)!.ratio
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [frame, setFrame] = useState<Frame | null>(null)
  const [busy, setBusy] = useState(false)
  const drag = useRef<{ mode: 'move' | 'resize'; startX: number; startY: number; start: Frame } | null>(null)

  // Load the picture so its pixels can be read (needs the file served with CORS).
  useEffect(() => {
    const el = new Image()
    el.crossOrigin = 'anonymous'
    el.onload = () => setImg(el)
    el.onerror = () => onError('This picture could not be opened for cropping. If it comes from a web address, download it and add it to the page first.')
    el.src = src
  }, [src, onError])

  useEffect(() => {
    if (img) setFrame(fullFrame(img.naturalWidth, img.naturalHeight, ratio))
  }, [img, ratio])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const scale = useMemo(() => (img ? Math.min(MAX_W() / img.naturalWidth, MAX_H() / img.naturalHeight, 1) : 1), [img])

  /** Keeps the frame inside the picture and at least 24 screen pixels big. */
  const clamp = useCallback(
    (f: Frame): Frame => {
      if (!img) return f
      const W = img.naturalWidth
      const H = img.naturalHeight
      const max = fullFrame(W, H, ratio)
      let w = Math.min(Math.max(f.w, 24 / scale), max.w)
      let h = w / ratio
      if (h > max.h) {
        h = max.h
        w = h * ratio
      }
      return { x: Math.min(Math.max(f.x, 0), W - w), y: Math.min(Math.max(f.y, 0), H - h), w, h }
    },
    [img, ratio, scale]
  )

  const onPointerDown = (mode: 'move' | 'resize') => (e: React.PointerEvent) => {
    if (!frame) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.target as Element).setPointerCapture(e.pointerId)
    drag.current = { mode, startX: e.clientX, startY: e.clientY, start: frame }
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.startX) / scale
    const dy = (e.clientY - d.startY) / scale
    if (d.mode === 'move') setFrame(clamp({ ...d.start, x: d.start.x + dx, y: d.start.y + dy }))
    else {
      // Corner: grow or shrink, keeping the shape and the top-left corner.
      const w = Math.max(d.start.w + dx, (d.start.h + dy) * ratio)
      setFrame(clamp({ x: d.start.x, y: d.start.y, w, h: w / ratio }))
    }
  }
  const onPointerUp = (): void => {
    drag.current = null
  }
  const onWheel = (e: React.WheelEvent): void => {
    if (!frame) return
    const factor = e.deltaY > 0 ? 0.95 : 1.05
    const w = frame.w * factor
    const h = w / ratio
    setFrame(clamp({ x: frame.x + (frame.w - w) / 2, y: frame.y + (frame.h - h) / 2, w, h }))
  }

  const crop = async (): Promise<void> => {
    if (!img || !frame) return
    setBusy(true)
    try {
      const w = Math.max(1, Math.round(frame.w))
      const h = Math.max(1, Math.round(frame.h))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')!
      if (shape === 'circle') {
        ctx.beginPath()
        ctx.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, Math.PI * 2)
        ctx.clip()
      }
      ctx.drawImage(img, frame.x, frame.y, frame.w, frame.h, 0, 0, w, h)
      // Photos stay JPEG (small files); a circle needs PNG for its see-through corners.
      const jpeg = shape !== 'circle' && /\.(jpe?g|webp)(\?|$)/i.test(src)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, jpeg ? 'image/jpeg' : 'image/png', 0.92))
      if (!blob) throw new Error('The picture could not be made.')
      onDone(new Uint8Array(await blob.arrayBuffer()), jpeg ? 'jpg' : 'png', shape)
    } catch (e) {
      onError(e instanceof Error && e.name === 'SecurityError' ? 'This picture comes from the web and cannot be cropped here. Download it and add it to the page first.' : String(e instanceof Error ? e.message : e))
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="panel crop-panel" role="dialog" aria-label="Crop picture">
        <div className="crop-shapes">
          {CROP_SHAPES.map((s) => (
            <button key={s.value} className={`crop-shape${s.value === shape ? ' selected' : ''}`} onClick={() => setShape(s.value)}>
              <span className={`crop-shape-sample ${s.value}`} />
              {s.label}
            </button>
          ))}
        </div>
        <div className="crop-stage-wrap">
          {img && frame ? (
            <div
              className="crop-stage"
              style={{ width: img.naturalWidth * scale, height: img.naturalHeight * scale }}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onWheel={onWheel}
            >
              <img src={src} alt="" draggable={false} />
              <div
                className={`crop-frame${shape === 'circle' ? ' circle' : ''}`}
                style={{ left: frame.x * scale, top: frame.y * scale, width: frame.w * scale, height: frame.h * scale }}
                onPointerDown={onPointerDown('move')}
              >
                <span className="crop-corner" onPointerDown={onPointerDown('resize')} />
              </div>
            </div>
          ) : (
            <div className="crop-loading">Opening the picture…</div>
          )}
        </div>
        <p className="settings-note crop-help">Drag the frame to choose the part to keep; drag its corner or use the mouse wheel to change its size.</p>
        <div className="crop-buttons">
          <button className="ghost-button" onClick={onCancel}>
            Cancel
          </button>
          <button className="primary-button" disabled={!frame || busy} onClick={() => void crop()}>
            {busy ? 'Cropping…' : 'Crop'}
          </button>
        </div>
      </div>
    </div>
  )
}
