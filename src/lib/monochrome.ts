export type ColorMode = 'color' | 'grayscale' | 'bw'

export type MonoSettings = {
  mode: ColorMode
  threshold: number
}

export const DEFAULT_THRESHOLD = 128
export const MIN_THRESHOLD = 1
export const MAX_THRESHOLD = 254

export function clampThreshold(value: number): number {
  return Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, Math.round(value)))
}

/**
 * Converts the canvas pixels in place. Uses the Rec. 709 weights that the CSS
 * `grayscale()` filter applies over sRGB, so previews match the exported file —
 * with Rec. 601 the two disagree badly on saturated greens.
 */
export function applyMonochrome(canvas: HTMLCanvasElement, settings: MonoSettings) {
  if (settings.mode === 'color') return

  const ctx = canvas.getContext('2d')!
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const data = imageData.data
  const threshold = clampThreshold(settings.threshold)

  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    const value = settings.mode === 'bw' ? (luma >= threshold ? 255 : 0) : luma
    data[i] = value
    data[i + 1] = value
    data[i + 2] = value
  }

  ctx.putImageData(imageData, 0, 0)
}

/**
 * CSS approximation of {@link applyMonochrome} for the thumbnail grid.
 * For 'bw', brightness moves the threshold onto the 50% pivot that the huge
 * contrast boost snaps around, since CSS filters run in listed order.
 */
export function cssFilterFor(settings: MonoSettings): string | undefined {
  if (settings.mode === 'color') return undefined
  if (settings.mode === 'grayscale') return 'grayscale(1)'
  const brightness = 127.5 / clampThreshold(settings.threshold)
  return `grayscale(1) brightness(${brightness.toFixed(3)}) contrast(1000)`
}

/** Flat black-and-white output compresses far better as PNG than as JPEG. */
export function encodingFor(settings: MonoSettings): { mimeType: 'image/png' | 'image/jpeg'; quality: number } {
  return settings.mode === 'bw'
    ? { mimeType: 'image/png', quality: 1 }
    : { mimeType: 'image/jpeg', quality: 0.92 }
}

export function canvasToBytes(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/jpeg',
  quality: number
): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => {
        if (!blob) {
          reject(new Error('Failed to encode canvas'))
          return
        }
        resolve(blob.arrayBuffer())
      },
      mimeType,
      quality
    )
  })
}

/** PDFs and transparent PNGs need an opaque ground before luma is measured. */
export function createWhiteCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return canvas
}
