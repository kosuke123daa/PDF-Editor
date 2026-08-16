import { useState, useCallback, useRef } from 'react'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  rectSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { FileUp, Download, Trash2, GripVertical, Loader2, FileImage, FileText, Contrast } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { generatePreviews, buildPdf, type FileItem, type PageEntry } from '@/lib/pdfUtils'
import {
  cssFilterFor,
  DEFAULT_THRESHOLD,
  MAX_THRESHOLD,
  MIN_THRESHOLD,
  type ColorMode,
} from '@/lib/monochrome'

const COLOR_MODES: { value: ColorMode; label: string }[] = [
  { value: 'color', label: 'Color' },
  { value: 'grayscale', label: 'Grayscale' },
  { value: 'bw', label: 'B&W' },
]

const FILE_SUFFIX: Record<ColorMode, string> = {
  color: '',
  grayscale: '-grayscale',
  bw: '-bw',
}

type SortablePageCardProps = {
  entry: PageEntry
  index: number
  filter?: string
  onRemove: () => void
}

function SortablePageCard({ entry, index, filter, onRemove }: SortablePageCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `${entry.fileId}-${entry.pageIndex}`,
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'relative group bg-white border rounded-lg overflow-hidden shadow-sm select-none',
        isDragging ? 'opacity-50 shadow-lg z-50' : ''
      )}
    >
      <div
        {...attributes}
        {...listeners}
        className="absolute top-1 left-1 z-10 p-1 rounded cursor-grab active:cursor-grabbing bg-white/80 opacity-0 group-hover:opacity-100 transition-opacity"
      >
        <GripVertical className="w-4 h-4 text-gray-500" />
      </div>

      <button
        onClick={onRemove}
        className="absolute top-1 right-1 z-10 p-1 rounded bg-white/80 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-50 hover:text-red-600"
      >
        <Trash2 className="w-4 h-4" />
      </button>

      <div className="aspect-[3/4] bg-gray-100 flex items-center justify-center overflow-hidden">
        <img
          src={entry.preview}
          alt={`Page ${index + 1}`}
          className="object-contain w-full h-full"
          style={{ filter }}
          draggable={false}
        />
      </div>

      <div className="px-2 py-1 text-center">
        <span className="text-xs text-gray-500">{index + 1}</span>
      </div>
    </div>
  )
}

export default function App() {
  const [files, setFiles] = useState<FileItem[]>([])
  const [pageOrder, setPageOrder] = useState<PageEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [buildingPdf, setBuildingPdf] = useState(false)
  const [buildProgress, setBuildProgress] = useState(0)
  const [colorMode, setColorMode] = useState<ColorMode>('color')
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD)
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const processFiles = useCallback(async (rawFiles: File[]) => {
    const accepted = rawFiles.filter(f =>
      f.type === 'image/png' || f.type === 'image/jpeg' || f.type === 'application/pdf'
    )
    if (accepted.length === 0) return

    setLoading(true)
    try {
      const newItems: FileItem[] = []
      const newEntries: PageEntry[] = []

      for (const file of accepted) {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
        const { pageCount, previews } = await generatePreviews(file)
        const item: FileItem = {
          id,
          file,
          type: file.type === 'application/pdf' ? 'pdf' : 'image',
          pageCount,
          previews,
        }
        newItems.push(item)
        for (let i = 0; i < pageCount; i++) {
          newEntries.push({ fileId: id, pageIndex: i, preview: previews[i] })
        }
      }

      setFiles(prev => [...prev, ...newItems])
      setPageOrder(prev => [...prev, ...newEntries])
    } finally {
      setLoading(false)
    }
  }, [])

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      processFiles(Array.from(e.target.files))
      e.target.value = ''
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    processFiles(Array.from(e.dataTransfer.files))
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    setPageOrder(prev => {
      const ids = prev.map(e => `${e.fileId}-${e.pageIndex}`)
      const oldIndex = ids.indexOf(active.id as string)
      const newIndex = ids.indexOf(over.id as string)
      return arrayMove(prev, oldIndex, newIndex)
    })
  }

  const removePage = (index: number) => {
    setPageOrder(prev => prev.filter((_, i) => i !== index))
  }

  const clearAll = () => {
    files.forEach(f => f.previews.forEach(p => {
      if (p.startsWith('blob:')) URL.revokeObjectURL(p)
    }))
    setFiles([])
    setPageOrder([])
  }

  const monoSettings = { mode: colorMode, threshold }
  const previewFilter = cssFilterFor(monoSettings)

  const downloadPdf = async () => {
    if (pageOrder.length === 0) return
    setBuildingPdf(true)
    setBuildProgress(0)
    try {
      const bytes = await buildPdf(files, pageOrder, monoSettings, completed =>
        setBuildProgress(completed)
      )
      const blob = new Blob([bytes as unknown as ArrayBuffer], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `merged${FILE_SUFFIX[colorMode]}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setBuildingPdf(false)
    }
  }

  const sortableIds = pageOrder.map(e => `${e.fileId}-${e.pageIndex}`)
  const totalPages = pageOrder.length
  const fileCount = files.length

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FileText className="w-6 h-6 text-red-500" />
          <h1 className="text-xl font-semibold">PDF Converter</h1>
        </div>
        <div className="flex items-center gap-2">
          {fileCount > 0 && (
            <>
              <Badge variant="secondary">{fileCount} file{fileCount > 1 ? 's' : ''}</Badge>
              <Badge variant="secondary">{totalPages} page{totalPages > 1 ? 's' : ''}</Badge>
              <Button variant="outline" size="sm" onClick={clearAll}>
                <Trash2 className="w-4 h-4 mr-1" />
                Clear all
              </Button>
            </>
          )}
          <Button
            onClick={downloadPdf}
            disabled={totalPages === 0 || buildingPdf}
            className="gap-2"
          >
            {buildingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {buildingPdf && totalPages > 0 ? `${buildProgress} / ${totalPages}` : 'Download PDF'}
          </Button>
        </div>
      </header>

      <main className="p-6 max-w-7xl mx-auto space-y-6">
        <div
          className={cn(
            'border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors',
            dragOver ? 'border-primary bg-primary/5' : 'border-gray-300 hover:border-gray-400 bg-white'
          )}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,application/pdf"
            className="hidden"
            onChange={handleFileInput}
          />
          <div className="flex flex-col items-center gap-3">
            {loading ? (
              <Loader2 className="w-10 h-10 text-gray-400 animate-spin" />
            ) : (
              <div className="flex gap-2">
                <FileUp className="w-10 h-10 text-gray-400" />
                <FileImage className="w-10 h-10 text-gray-400" />
              </div>
            )}
            <div>
              <p className="font-medium text-gray-700">
                {loading ? 'Processing...' : 'Drop files here or click to upload'}
              </p>
              <p className="text-sm text-gray-500 mt-1">PNG, JPEG, PDF supported</p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-white px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-medium text-gray-700">
            <Contrast className="w-4 h-4 text-gray-500" />
            Output color
          </div>

          <div className="inline-flex rounded-md border bg-gray-50 p-0.5">
            {COLOR_MODES.map(mode => (
              <button
                key={mode.value}
                onClick={() => setColorMode(mode.value)}
                className={cn(
                  'px-3 py-1.5 text-sm rounded transition-colors',
                  colorMode === mode.value
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-gray-600 hover:bg-gray-200'
                )}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {colorMode === 'bw' && (
            <label className="flex items-center gap-2 text-sm text-gray-600">
              Threshold
              <input
                type="range"
                min={MIN_THRESHOLD}
                max={MAX_THRESHOLD}
                value={threshold}
                onChange={e => setThreshold(Number(e.target.value))}
                className="w-40 accent-primary"
              />
              <span className="w-8 text-right tabular-nums">{threshold}</span>
            </label>
          )}

          {colorMode !== 'color' && (
            <p className="basis-full text-xs text-gray-500 sm:basis-auto sm:ml-auto sm:text-right">
              Pages are rasterized at 150 DPI on export, so text is no longer selectable.
            </p>
          )}
        </div>

        {pageOrder.length > 0 && (
          <div>
            <p className="text-sm text-gray-500 mb-3">
              Drag to reorder pages. Hover over a page to remove it.
            </p>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext items={sortableIds} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3">
                  {pageOrder.map((entry, index) => (
                    <SortablePageCard
                      key={`${entry.fileId}-${entry.pageIndex}`}
                      entry={entry}
                      index={index}
                      filter={previewFilter}
                      onRemove={() => removePage(index)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          </div>
        )}

        {pageOrder.length === 0 && !loading && (
          <div className="text-center py-10 text-gray-400">
            <p>No pages added yet. Upload images or PDFs above.</p>
          </div>
        )}
      </main>
    </div>
  )
}
