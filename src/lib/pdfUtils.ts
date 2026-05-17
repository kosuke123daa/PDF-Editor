import { PDFDocument } from 'pdf-lib'
import * as pdfjsLib from 'pdfjs-dist'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.js',
  import.meta.url
).toString()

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

export async function buildPdf(files: FileItem[], pageOrder: PageEntry[]): Promise<Uint8Array> {
  const mergedPdf = await PDFDocument.create()

  for (const entry of pageOrder) {
    const fileItem = files.find(f => f.id === entry.fileId)
    if (!fileItem) continue

    if (fileItem.type === 'pdf') {
      const arrayBuffer = await fileItem.file.arrayBuffer()
      const srcPdf = await PDFDocument.load(arrayBuffer)
      const [copiedPage] = await mergedPdf.copyPages(srcPdf, [entry.pageIndex])
      mergedPdf.addPage(copiedPage)
    } else {
      const arrayBuffer = await fileItem.file.arrayBuffer()
      const mimeType = fileItem.file.type as 'image/png' | 'image/jpeg'
      const image = mimeType === 'image/png'
        ? await mergedPdf.embedPng(arrayBuffer)
        : await mergedPdf.embedJpg(arrayBuffer)

      const { width, height } = image.size()
      const page = mergedPdf.addPage([width, height])
      page.drawImage(image, { x: 0, y: 0, width, height })
    }
  }

  return mergedPdf.save()
}
