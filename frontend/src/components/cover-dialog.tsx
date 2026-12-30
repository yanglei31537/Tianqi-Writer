import { useQueryClient } from "@tanstack/react-query"
import { ImagePlus, Move, RotateCcw, ZoomIn } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { BookCover, editionLabel } from "@/components/book-cover"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { api, type Project } from "@/lib/api"
import {
  type CoverPosition,
  coverRect,
  drawCover,
  encodeCover,
  loadCoverImage,
} from "@/lib/cover-image"
import { cn } from "@/lib/utils"

const center: CoverPosition = { x: 0.5, y: 0.5, zoom: 1 }
const clamp = (value: number) => Math.min(1, Math.max(0, value))
const arrowSteps: Record<string, [number, number]> = {
  ArrowRight: [1, 0],
  ArrowLeft: [-1, 0],
  ArrowDown: [0, 1],
  ArrowUp: [0, -1],
}

interface CoverProps {
  image?: string | null
  title: string
  type: Project["type"]
}

interface CropProps {
  image: ImageBitmap
  onChange: (value: CoverPosition) => void
  position: CoverPosition
}

function CropPreview({ image, position, onChange }: CropProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ pointer: number; left: number; top: number; start: CoverPosition } | null>(
    null
  )
  useLayoutEffect(() => {
    if (canvas.current) {
      drawCover(canvas.current, image, position)
    }
  }, [image, position])
  function move(from: CoverPosition, dx: number, dy: number) {
    const crop = coverRect(image, from)
    const offsetX = image.width - crop.width
    const offsetY = image.height - crop.height
    onChange({
      zoom: from.zoom,
      x: offsetX > 0.001 ? clamp(from.x - (dx * crop.width) / offsetX) : 0.5,
      y: offsetY > 0.001 ? clamp(from.y - (dy * crop.height) / offsetY) : 0.5,
    })
  }
  return (
    <div className="shelf-jacket">
      <canvas
        aria-label={position.fit ? "完整封面预览" : "调整封面位置"}
        className={cn(
          "size-full outline-none focus-visible:ring-3 focus-visible:ring-primary focus-visible:ring-inset",
          !position.fit && "cursor-grab touch-none active:cursor-grabbing"
        )}
        height={812}
        onKeyDown={(event) => {
          const step = arrowSteps[event.key]
          if (!step || position.fit) {
            return
          }
          event.preventDefault()
          const nudge = event.shiftKey ? 0.1 : 0.02
          move(position, step[0] * nudge, step[1] * nudge)
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || position.fit) {
            return
          }
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = {
            pointer: event.pointerId,
            left: event.clientX,
            top: event.clientY,
            start: position,
          }
        }}
        onPointerMove={(event) => {
          const current = drag.current
          if (!current || event.pointerId !== current.pointer) {
            return
          }
          const box = event.currentTarget.getBoundingClientRect()
          move(
            current.start,
            (event.clientX - current.left) / box.width,
            (event.clientY - current.top) / box.height
          )
        }}
        ref={canvas}
        tabIndex={position.fit ? -1 : 0}
        width={560}
      />
    </div>
  )
}

function CropControls({
  position,
  setPosition,
  busy,
}: {
  position: CoverPosition
  setPosition: (value: CoverPosition) => void
  busy: boolean
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
        {[false, true].map((fit) => (
          <button
            aria-pressed={!!position.fit === fit}
            className={cn(
              "rounded-lg px-2 py-1.5 font-medium text-muted-foreground text-xs outline-offset-2",
              !!position.fit === fit && "bg-background text-ai shadow-sm"
            )}
            disabled={busy}
            key={String(fit)}
            onClick={() => setPosition({ ...position, fit })}
            type="button"
          >
            {fit ? "完整显示" : "铺满封面"}
          </button>
        ))}
      </div>
      {position.fit ? (
        <p className="text-muted-foreground text-xs leading-5">
          保留整张图的内容，用虚化的背景填充空白。
        </p>
      ) : (
        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2">
            <ZoomIn className="size-4 text-muted-foreground" />
            缩放
            <span className="ml-auto text-muted-foreground text-xs tabular-nums">
              {Math.round(position.zoom * 100)}%
            </span>
          </div>
          <input
            aria-label="封面缩放"
            className="block w-full cursor-pointer accent-primary"
            disabled={busy}
            max={3}
            min={1}
            onChange={(e) => setPosition({ ...position, zoom: e.currentTarget.valueAsNumber })}
            step={0.01}
            type="range"
            value={position.zoom}
          />
          <p className="flex items-center gap-2 text-muted-foreground text-xs">
            <Move className="size-3.5" />
            拖动图片或用方向键调整位置
          </p>
          <Button
            className="text-xs"
            disabled={busy}
            onClick={() => setPosition(center)}
            size="sm"
            type="button"
            variant="outline"
          >
            <RotateCcw className="size-3.5" />
            重置位置
          </Button>
        </div>
      )}
    </div>
  )
}

interface CoverDialogProps extends CoverProps {
  immediate?: boolean
  onApply: (value: string | null) => Promise<void> | void
  onClose: () => void
}

function useLocalCover() {
  const input = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<ImageBitmap | null>(null)
  const [position, setPosition] = useState(center)
  const [fallback, setFallback] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
    },
    []
  )
  useEffect(() => () => source?.close(), [source])
  const busy = loading || saving
  async function select(file: File | undefined) {
    if (!file || saving) {
      return
    }
    const id = ++request.current
    setLoading(true)
    setError("")
    try {
      const decoded = await loadCoverImage(file)
      if (id !== request.current) {
        decoded.close()
        return
      }
      setSource(decoded)
      setPosition(center)
      setFallback(false)
    } catch (e) {
      if (id === request.current) {
        setError(e instanceof Error ? e.message : "无法读取这张图片，请换一张。")
      }
    } finally {
      if (id === request.current) {
        setLoading(false)
      }
    }
  }
  function reset() {
    setSource(null)
    setFallback(true)
    setError("")
  }
  return {
    input,
    source,
    position,
    setPosition,
    fallback,
    loading,
    saving,
    setSaving,
    error,
    setError,
    busy,
    select,
    reset,
  }
}

function CoverDialog({ image, title, type, onClose, onApply, immediate }: CoverDialogProps) {
  const {
    input,
    source,
    position,
    setPosition,
    fallback,
    loading,
    saving,
    setSaving,
    error,
    setError,
    busy,
    select,
    reset,
  } = useLocalCover()
  const [dragOver, setDragOver] = useState(false)
  const chooseLabel = source ? "换一张图片" : "从电脑选择图片"
  const applyLabel = immediate ? "保存封面" : "使用封面"
  const canApply = !!source || (fallback && !!image)
  async function apply() {
    if (busy || !canApply) {
      return
    }
    setSaving(true)
    setError("")
    try {
      await onApply(source ? encodeCover(source, position) : null)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : "封面保存失败，请重试。")
      setSaving(false)
    }
  }
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!(open || saving)) {
          onClose()
        }
      }}
      open
    >
      <DialogContent
        className={cn(
          "max-h-[92dvh] overflow-y-auto rounded-3xl p-5 sm:max-w-[620px] sm:p-6",
          dragOver && "ring-2 ring-primary"
        )}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragOver(false)
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          select(e.dataTransfer.files[0])
        }}
        onPaste={(e) => {
          const file = e.clipboardData.files[0]
          if (file) {
            e.preventDefault()
            select(file)
          }
        }}
        showCloseButton={!saving}
      >
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle>更换封面</DialogTitle>
          <DialogDescription className="truncate">{title.trim() || "未命名作品"}</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 items-center gap-5 sm:grid-cols-[242px_1fr] sm:gap-7">
          <div className="flex items-center justify-center rounded-2xl bg-muted/65 py-5 sm:py-7">
            <div className="w-[min(145px,29dvh)] sm:w-[184px]">
              {source ? (
                <CropPreview image={source} onChange={setPosition} position={position} />
              ) : (
                <BookCover
                  edition={editionLabel(type)}
                  image={fallback ? null : image}
                  title={title.trim()}
                />
              )}
            </div>
          </div>
          <div className="min-w-0 space-y-5">
            <input
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              aria-label="本地封面图片"
              className="hidden"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                select(file)
              }}
              ref={input}
              type="file"
            />
            <button
              className="flex w-full flex-col items-center gap-1.5 rounded-2xl border border-primary/35 border-dashed bg-primary/[.035] px-3 py-4 text-center transition-colors hover:border-primary/70 hover:bg-primary/[.07] focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              disabled={busy}
              onClick={() => input.current?.click()}
              type="button"
            >
              <ImagePlus className="mb-1 size-6 text-ai" strokeWidth={1.7} />
              <span className="font-medium text-ai text-sm">
                {loading ? "正在读取图片…" : chooseLabel}
              </span>
              <span className="text-muted-foreground text-xs">也可拖入或粘贴图片</span>
              <span className="text-muted-foreground text-xs">JPG、PNG、WebP · 最大 20 MB</span>
            </button>
            {source ? (
              <CropControls busy={busy} position={position} setPosition={setPosition} />
            ) : (
              <p className="text-muted-foreground text-xs leading-5">
                {fallback
                  ? "将恢复随书名生成的默认封面。"
                  : "选图后可裁切或完整显示。封面仅保存在本机，原图保持不变。"}
              </p>
            )}
            {error && (
              <p className="break-words text-destructive text-sm" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
        <DialogFooter className="flex-row flex-wrap items-center justify-end gap-2 border-t pt-4">
          {(image || source) && !fallback && (
            <Button
              className="mr-auto px-1 text-muted-foreground text-xs"
              disabled={busy}
              onClick={reset}
              type="button"
              variant="ghost"
            >
              恢复默认封面
            </Button>
          )}
          <Button disabled={saving} onClick={onClose} type="button" variant="outline">
            取消
          </Button>
          <Button disabled={busy || !canApply} onClick={apply} type="button">
            {saving ? "正在保存…" : applyLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function CoverField({
  image,
  title,
  type,
  onChange,
}: CoverProps & { onChange: (value: string | null) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className="group flex w-20 shrink-0 flex-col items-center gap-3 rounded-lg py-0.5 text-ai text-xs outline-offset-4"
        onClick={() => setOpen(true)}
        type="button"
      >
        <span className="w-16 transition-transform group-hover:-translate-y-0.5">
          <BookCover edition={editionLabel(type)} image={image} title={title.trim()} />
        </span>
        <span>{image ? "更换封面" : "选择封面"}</span>
      </button>
      {open && (
        <CoverDialog
          image={image}
          onApply={onChange}
          onClose={() => setOpen(false)}
          title={title}
          type={type}
        />
      )}
    </>
  )
}

export function ShelfCoverDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const client = useQueryClient()
  async function save(coverImage: string | null) {
    if (!api.projects.update) {
      throw new Error("暂时无法保存封面。")
    }
    await api.projects.update(project.id, { coverImage })
    await Promise.all([
      client.invalidateQueries({ queryKey: ["projects"] }),
      client.invalidateQueries({ queryKey: ["project", project.id] }),
    ])
    toast.success(coverImage ? "封面已更换" : "已恢复默认封面")
  }
  return (
    <CoverDialog
      image={project.coverImage}
      immediate
      onApply={save}
      onClose={onClose}
      title={project.title}
      type={project.type}
    />
  )
}
