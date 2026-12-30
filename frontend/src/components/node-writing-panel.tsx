import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Loader2, Sparkles, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ApiError, api, type TextBlock } from "@/lib/api"

interface NodeWritingPanelProps {
  nodeId: string
  projectId: string
}

function TextBlockEditor({
  projectId,
  nodeId,
  block,
  index,
  onChanged,
}: {
  block: TextBlock
  index: number
  nodeId: string
  onChanged: () => void
  projectId: string
}) {
  const [value, setValue] = useState(block.content ?? "")

  const updateMutation = useMutation({
    scope: { id: `canvas-edit-${projectId}` },
    mutationFn: async (content: string) =>
      await api.graph.updateTextBlock(projectId, nodeId, block.id, { content }),
    onSuccess: onChanged,
    onError: () => toast.error("草稿保存失败"),
  })

  const deleteMutation = useMutation({
    scope: { id: `canvas-edit-${projectId}` },
    mutationFn: async () => await api.graph.deleteTextBlock(projectId, nodeId, block.id),
    onSuccess: onChanged,
    onError: () => toast.error("草稿删除失败"),
  })

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Badge variant="outline">第 {index + 1} 段</Badge>
          <span className="text-muted-foreground text-xs">{block.wordCount || 0} 字</span>
          {updateMutation.isPending && (
            <span className="text-muted-foreground text-xs">保存中…</span>
          )}
        </div>
        <ConfirmDialog
          cancelText="取消"
          confirmText="删除"
          description="删除后无法恢复这段草稿。"
          disabled={deleteMutation.isPending}
          onConfirm={() => deleteMutation.mutate()}
          title="删除这段文字？"
          variant="destructive"
        >
          <Button
            aria-label={`删除第 ${index + 1} 段`}
            className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
            disabled={deleteMutation.isPending}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </ConfirmDialog>
      </div>
      <Textarea
        aria-label={`第 ${index + 1} 段草稿`}
        className="min-h-40 rounded-xl border-0 bg-muted leading-6"
        onBlur={() => {
          if (value !== (block.content ?? "")) {
            updateMutation.mutate(value)
          }
        }}
        onChange={(e) => setValue(e.target.value)}
        value={value}
      />
    </div>
  )
}

export function NodeWritingPanel({ projectId, nodeId }: NodeWritingPanelProps) {
  const queryClient = useQueryClient()
  const [newBlockContent, setNewBlockContent] = useState("")
  const [instructions, setInstructions] = useState("")
  const [needsProvider, setNeedsProvider] = useState(false)

  const {
    data: textBlocks = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["text-blocks", projectId, nodeId],
    queryFn: async () => await api.graph.listTextBlocks(projectId, nodeId),
  })

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["text-blocks", projectId, nodeId] })
    queryClient.invalidateQueries({ queryKey: ["graph-nodes", projectId] })
  }

  const createMutation = useMutation({
    scope: { id: `canvas-edit-${projectId}` },
    mutationFn: async (content: string) =>
      await api.graph.createTextBlock(projectId, {
        storyNodeId: nodeId,
        content,
        orderIndex: textBlocks.reduce((last, block) => Math.max(last, block.orderIndex), -1) + 1,
      }),
    onSuccess: () => {
      setNewBlockContent("")
      refresh()
    },
    onError: () => toast.error("未能添加这段文字"),
  })

  const generateMutation = useMutation({
    scope: { id: `canvas-edit-${projectId}` },
    mutationFn: async () =>
      await api.graph.generateDraft(projectId, nodeId, {
        instructions: instructions.trim() || undefined,
      }),
    onSuccess: (result) => {
      toast.success(`草稿已生成（${result.wordCount} 字，模型服务：${result.provider}）`)
      setInstructions("")
      refresh()
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "no_provider") {
        setNeedsProvider(true)
        return
      }
      toast.error(error instanceof Error ? error.message : "草稿生成失败")
    },
  })

  return (
    <div className="space-y-5">
      {/* AI Generation */}
      <div className="space-y-3 rounded-2xl bg-ai-soft p-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <span className="font-medium text-sm">生成草稿</span>
        </div>
        <p className="text-muted-foreground text-xs">
          AI 会参考这里关联的角色、地点、世界观、情节线和已有草稿。
        </p>
        {needsProvider ? (
          <div className="space-y-2 text-sm">
            <p>尚未连接 AI 服务。</p>
            <Button asChild size="sm" variant="outline">
              <Link to="/dashboard/ai">设置 AI 服务</Link>
            </Button>
          </div>
        ) : (
          <>
            <Textarea
              aria-label="草稿要求"
              className="min-h-20 rounded-xl border-0 leading-6"
              disabled={generateMutation.isPending}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="补充要求（可选），例如“节奏紧张，以真相揭晓收尾”"
              value={instructions}
            />
            <Button
              className="w-full"
              disabled={generateMutation.isPending}
              onClick={() => generateMutation.mutate()}
              size="sm"
              type="button"
            >
              {generateMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 正在撰写草稿…
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 h-4 w-4" /> 生成草稿
                </>
              )}
            </Button>
          </>
        )}
      </div>

      {/* Existing text blocks */}
      {isLoading && <div className="py-4 text-center text-muted-foreground text-sm">加载中…</div>}
      {isError && (
        <p className="text-sm">
          草稿读取失败{" "}
          <Button onClick={() => refetch()} variant="ghost">
            重试
          </Button>
        </p>
      )}
      {!(isError || isLoading) && textBlocks.length === 0 && (
        <div className="py-2 text-center text-muted-foreground text-sm">
          还没有草稿。可以自己写，也可以让 AI 起草。
        </div>
      )}
      {textBlocks.map((block, index) => (
        <TextBlockEditor
          block={block}
          index={index}
          key={block.id}
          nodeId={nodeId}
          onChanged={refresh}
          projectId={projectId}
        />
      ))}

      {/* Add new block */}
      <div className="space-y-2">
        <Label className="font-medium text-sm" htmlFor="new-text-block">
          添加一段文字
        </Label>
        <Textarea
          className="min-h-28 rounded-xl border-0 bg-muted leading-6"
          disabled={createMutation.isPending}
          id="new-text-block"
          onChange={(e) => setNewBlockContent(e.target.value)}
          placeholder="为这个故事元素撰写内容…"
          value={newBlockContent}
        />
        <Button
          className="w-full"
          disabled={isLoading || isError || !newBlockContent.trim() || createMutation.isPending}
          onClick={() => createMutation.mutate(newBlockContent)}
          size="sm"
          type="button"
          variant="outline"
        >
          {createMutation.isPending ? "添加中…" : "添加一段文字"}
        </Button>
      </div>
    </div>
  )
}
