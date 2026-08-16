import { PDFDocument } from 'pdf-lib'
import * as pdfjsLib from 'pdfjs-dist'
import {
  applyMonochrome,
  canvasToBytes,
  createWhiteCanvas,
  encodingFor,
  DEFAULT_THRESHOLD,
  type MonoSettings,
} from '@/lib/monochrome'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.js',
  import.meta.url
).toString()

/** ~150 DPI, since PDF user units are 1/72 inch. */
const EXPORT_SCALE = 150 / 72
const MAX_EXPORT_PIXELS = 4000

export type FileItem = {
  id: string
  file: File
  type: 'image' | 'pdf'
  pageCount: number
  previews: string[]
}

export async function generatePreviews(file: File): Promise<{ pageCount: number; previews: string[] }> {
  if (file.type === 'application/pdf') {
    return generatePdfPreviews(file)
  }
  const url = URL.createObjectURL(file)
  return { pageCount: 1, previews: [url] }
}

async function generatePdfPreviews(file: File): Promise<{ pageCount: number; previews: string[] }> {
  const arrayBuffer = await file.arrayBuffer()
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise
  const pageCount = pdf.numPages
  const previews: string[] = []

  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i)
    const viewport = page.getViewport({ scale: 0.5 })
    const canvas = document.createElement('canvas')
    canvas.width = viewport.width
    canvas.height = viewport.height
    const ctx = canvas.getContext('2d')!
    await page.render({ canvasContext: ctx, viewport }).promise
    previews.push(canvas.toDataURL('image/jpeg', 0.7))
  }

  return { pageCount, previews }
}

export type PageEntry = {
  fileId: string
  pageIndex: number
  preview: string
}

/**
 * Loads each source file at most once per export, so a document whose pages
 * were interleaved with another file's is still parsed a single time.
 */
class SourceCache {
  private buffers = new Map<string, Promise<ArrayBuffer>>()
  private libDocs = new Map<string, Promise<PDFDocument>>()
  private jsDocs = new Map<string, Promise<pdfjsLib.PDFDocumentProxy>>()

  buffer(item: FileItem): Promise<ArrayBuffer> {
    let cached = this.buffers.get(item.id)
    if (!cached) {
      cached = item.file.arrayBuffer()
      this.buffers.set(item.id, cached)
    }
    return cached
  }

  libDoc(item: FileItem): Promise<PDFDocument> {
    let cached = this.libDocs.get(item.id)
    if (!cached) {
      cached = this.buffer(item).then(buffer => PDFDocument.load(buffer))
      this.libDocs.set(item.id, cached)
    }
    return cached
  }

  jsDoc(item: FileItem): Promise<pdfjsLib.PDFDocumentProxy> {
    let cached = this.jsDocs.get(item.id)
    if (!cached) {
      // pdf.js transfers the buffer to its worker, so hand it a copy.
      cached = this.buffer(item).then(
        buffer => pdfjsLib.getDocument({ data: buffer.slice(0) }).promise
      )
      this.jsDocs.set(item.id, cached)
    }
    return cached
  }

  async destroy() {
    for (const pending of this.jsDocs.values()) {
      try {
        const doc = await pending
        await doc.destroy()
      } catch {
        // A document that never loaded has nothing to release.
      }
    }
  }
}

function exportScaleFor(width: number, height: number): number {
  const longest = Math.max(width, height) * EXPORT_SCALE
  return longest > MAX_EXPORT_PIXELS
    ? MAX_EXPORT_PIXELS / Math.max(width, height)
    : EXPORT_SCALE
}

async function renderPdfPageToCanvas(
  doc: pdfjsLib.PDFDocumentProxy,
  pageIndex: number,
  settings: MonoSettings
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const page = await doc.getPage(pageIndex + 1)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: exportScaleFor(base.width, base.height) })

  const canvas = createWhiteCanvas(viewport.width, viewport.height)
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise
  applyMonochrome(canvas, settings)

  return { canvas, width: base.width, height: base.height }
}

async function renderImageToCanvas(
  file: File,
  settings: MonoSettings
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = createWhiteCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    applyMonochrome(canvas, settings)
    return { canvas, width: bitmap.width, height: bitmap.height }
  } finally {
    bitmap.close()
  }
}

async function embedCanvas(
  target: PDFDocument,
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  settings: MonoSettings
) {
  const { mimeType, quality } = encodingFor(settings)
  const bytes = await canvasToBytes(canvas, mimeType, quality)
  const image = mimeType === 'image/png'
    ? await target.embedPng(bytes)
    : await target.embedJpg(bytes)

  const page = target.addPage([width, height])
  page.drawImage(image, { x: 0, y: 0, width, height })
}

export async function buildPdf(
  files: FileItem[],
  pageOrder: PageEntry[],
  settings: MonoSettings = { mode: 'color', threshold: DEFAULT_THRESHOLD },
  onProgress?: (completed: number, total: number) => void
): Promise<Uint8Array> {
  const mergedPdf = await PDFDocument.create()
  const cache = new SourceCache()
  const monochrome = settings.mode !== 'color'

  try {
    for (let i = 0; i < pageOrder.length; i++) {
      const entry = pageOrder[i]
      const fileItem = files.find(f => f.id === entry.fileId)
      if (!fileItem) continue

      if (monochrome) {
        // Rasterizing is the only way to recolor existing page content, so the
        // color path below is kept intact for lossless merges.
        const { canvas, width, height } = fileItem.type === 'pdf'
          ? await renderPdfPageToCanvas(await cache.jsDoc(fileItem), entry.pageIndex, settings)
          : await renderImageToCanvas(fileItem.file, settings)
        await embedCanvas(mergedPdf, canvas, width, height, settings)
      } else if (fileItem.type === 'pdf') {
        const srcPdf = await cache.libDoc(fileItem)
        const [copiedPage] = await mergedPdf.copyPages(srcPdf, [entry.pageIndex])
        mergedPdf.addPage(copiedPage)
      } else {
        const arrayBuffer = await cache.buffer(fileItem)
        const image = fileItem.file.type === 'image/png'
          ? await mergedPdf.embedPng(arrayBuffer)
          : await mergedPdf.embedJpg(arrayBuffer)

        const { width, height } = image.size()
        const page = mergedPdf.addPage([width, height])
        page.drawImage(image, { x: 0, y: 0, width, height })
      }

      onProgress?.(i + 1, pageOrder.length)
    }

    return mergedPdf.save()
  } finally {
    await cache.destroy()
  }
}
