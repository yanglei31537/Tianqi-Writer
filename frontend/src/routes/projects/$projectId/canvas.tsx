import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import {
  Background,
  BackgroundVariant,
  type Connection,
  Controls,
  type Edge,
  Handle,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from "@xyflow/react"
import React, { useCallback, useMemo, useState } from "react"
import "@xyflow/react/dist/style.css"

import {
  BookPlus,
  Circle,
  Edit,
  FileText,
  Layers,
  Loader2,
  MapPin,
  Network,
  Plus,
  Redo2,
  Sparkles,
  Square,
  Target,
  Triangle,
  Undo2,
  UserRound,
  ZoomIn,
  ZoomOut,
} from "lucide-react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { GuidedTour, type TourStep, useTour } from "@/components/guided-tour"
import { NodeWritingPanel } from "@/components/node-writing-panel"
import { useTheme } from "@/components/theme-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarTrigger,
} from "@/components/ui/menubar"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  ApiError,
  api,
  type ConnectionType,
  type GraphConnection,
  type GraphNode,
  type GraphNodeType,
} from "@/lib/api"
import { computeTreeLayout } from "@/lib/graph-layout"

export const Route = createFileRoute("/projects/$projectId/canvas")({
  component: StoryCanvasPage,
})

// Story element types - now using our graph types
type StoryElementType = "premise" | "act" | "chapter" | "scene" | "beat" | "plot-point"

// Subtypes the expand endpoint can decompose one level down
const EXPANDABLE_SUBTYPES = new Set(["premise", "act", "chapter", "scene"])

// Steps whose targets are absent (e.g. no expand buttons on an empty canvas)
// are skipped automatically by GuidedTour
const CANVAS_TOUR_STEPS: TourStep[] = [
  {
    target: '[data-tour="premise-card"]',
    title: "从故事梗概开始",
    body: "先写一句梗概，之后可以从这里展开整个故事。",
  },
  {
    target: '[title="使用 AI 扩展"]',
    title: "扩展任意元素",
    body: "点星光按钮，让 AI 把梗概分成几幕，再逐步细化到章节和场景。",
  },
  {
    target: '[data-tour="canvas-elements"]',
    title: "手动添加故事元素",
    body: "点这里添加章节、场景或角色。拖动卡片下方的小圆点，连到另一张卡片的上方。",
  },
]

// Enhanced story node data interface matching our graph system
interface StoryNodeData extends Record<string, unknown> {
  characters: string[]

  // Visual properties
  color: string
  conflict: string
  description: string

  // Legacy field mapping
  elementType: StoryElementType

  // Story-specific fields (for backward compatibility)
  goals: string
  // Core graph node properties
  graphNodeId: string
  icon: string
  label: string
  // For character nodes: the codex character this node represents (null = unlinked placeholder)
  linkedCharacterId: string | null
  nodeType: GraphNodeType
  notes: string
  shape: string
  size: string
  subType?: string
  themes: string[]
}

// Story node type
type StoryNode = Node<StoryNodeData>

// Node type configurations
const nodeConfigs = {
  premise: {
    color: "bg-indigo-500",
    icon: <Sparkles className="h-4 w-4" />,
    label: "故事梗概",
    description: "故事的核心创意",
  },
  act: {
    color: "bg-blue-500",
    icon: <Layers className="h-4 w-4" />,
    label: "幕",
    description: "故事的主要结构分段",
  },
  chapter: {
    color: "bg-green-500",
    icon: <Square className="h-4 w-4" />,
    label: "章节",
    description: "由多个场景组成的叙事单元",
  },
  scene: {
    color: "bg-yellow-500",
    icon: <Circle className="h-4 w-4" />,
    label: "场景",
    description: "独立的戏剧性单元",
  },
  beat: {
    color: "bg-purple-500",
    icon: <Triangle className="h-4 w-4" />,
    label: "节拍",
    description: "最小的故事瞬间",
  },
  "plot-point": {
    color: "bg-red-500",
    icon: <Target className="h-4 w-4" />,
    label: "情节点",
    description: "推动故事转折的关键节点",
  },
}

const emptyNodes: GraphNode[] = []
const emptyConnections: GraphConnection[] = []
const linkedConfigs = {
  character: { label: "角色", icon: <UserRound className="size-4" /> },
  location: { label: "地点", icon: <MapPin className="size-4" /> },
  plot_thread: { label: "情节线", icon: nodeConfigs["plot-point"].icon },
  lore: { label: "世界观", icon: <FileText className="size-4" /> },
}
function nodePresentation(data: StoryNodeData) {
  return data.nodeType === "story_element"
    ? nodeConfigs[data.elementType]
    : linkedConfigs[data.nodeType]
}
function storyElementType(type?: string): StoryElementType {
  if (type === "plot_point") {
    return "plot-point"
  }
  return type && Object.hasOwn(nodeConfigs, type) ? (type as StoryElementType) : "scene"
}

// Custom Story Node Component
function StoryNode(
  props: NodeProps<StoryNode> & {
    onEdit?: (node: StoryNode) => void
    onExpand?: (graphNodeId: string, label: string) => void
  }
) {
  const { data, selected, id, onEdit, onExpand } = props
  const config = nodePresentation(data)

  const isExpandable =
    data.nodeType === "story_element" && EXPANDABLE_SUBTYPES.has(data.subType ?? "")

  const handleEdit = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (onEdit) {
      onEdit({
        id,
        type: "storyNode",
        position: { x: 0, y: 0 },
        data,
      } as StoryNode)
    }
  }

  const handleExpand = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (onExpand && data.graphNodeId) {
      onExpand(data.graphNodeId, data.label)
    }
  }

  return (
    <div
      className={`w-[232px] rounded-2xl bg-card p-3 text-card-foreground shadow-sm ring-1 transition-shadow hover:shadow-md ${selected ? "ring-2 ring-primary" : "ring-border"}`}
    >
      <div className="flex items-center gap-1 text-muted-foreground">
        <span className={`mr-1 size-2 rounded-full ${data.color}`} />
        <span className="mr-auto flex items-center gap-1 text-xs">
          {config.icon}
          {config.label}
        </span>
        {isExpandable && (
          <Button
            aria-label="使用 AI 扩展"
            className="nodrag size-7 text-primary"
            onClick={handleExpand}
            size="icon"
            title="使用 AI 扩展"
            variant="ghost"
          >
            <Sparkles />
          </Button>
        )}
        <Button
          aria-label={`编辑${config.label}`}
          className="nodrag size-7"
          onClick={handleEdit}
          size="icon"
          title="编辑"
          variant="ghost"
        >
          <Edit />
        </Button>
      </div>
      <h3 className="mt-1 truncate font-semibold text-sm" title={data.label}>
        {data.label}
      </h3>
      <div className="mt-1 space-y-0.5 text-muted-foreground text-xs leading-5 [overflow-wrap:anywhere]">
        {data.description && <p className="line-clamp-2 whitespace-pre-wrap">{data.description}</p>}
        {data.goals && <p className="truncate">目标 · {data.goals}</p>}
        {data.conflict && <p className="truncate">冲突 · {data.conflict}</p>}
      </div>

      {/* Connection Handles */}
      <Handle
        className="!size-3 !border-2 !border-background !bg-muted-foreground"
        position={Position.Top}
        type="target"
      />
      <Handle
        className="!size-3 !border-2 !border-background !bg-muted-foreground"
        position={Position.Bottom}
        type="source"
      />
    </div>
  )
}

// This will be moved inside the component to access state

// Initial nodes and edges - now empty, will be loaded dynamically
const initialNodes: StoryNode[] = []

const initialEdges: Edge[] = []

// Visual styling per connection type
const CONNECTION_EDGE_STYLES: Record<
  ConnectionType,
  { stroke: string; animated: boolean; label?: string }
> = {
  story_flow: { stroke: "#64748b", animated: true },
  character_arc: { stroke: "#3b82f6", animated: false, label: "角色" },
  setting: { stroke: "#22c55e", animated: false, label: "地点" },
  thematic: { stroke: "#a855f7", animated: false, label: "世界观" },
  plot_thread: { stroke: "#ef4444", animated: false, label: "情节" },
  reference: { stroke: "#94a3b8", animated: false },
}

const graphNodeTypeLabels: Record<string, string> = {
  story_element: "故事元素",
  character: "角色",
  location: "地点",
  lore: "世界观",
  plot_thread: "情节线",
}

const connectionTypeLabels: Record<string, string> = {
  story_flow: "故事流向",
  character_arc: "角色关系",
  setting: "地点关联",
  thematic: "主题关联",
  plot_thread: "情节关联",
  reference: "引用",
}

// Infer the semantic connection type from the two endpoint node types
function inferConnectionType(source: GraphNodeType, target: GraphNodeType): ConnectionType {
  if (source === "story_element" && target === "story_element") {
    return "story_flow"
  }
  if (source === "character" || target === "character") {
    return "character_arc"
  }
  if (source === "location" || target === "location") {
    return "setting"
  }
  if (source === "lore" || target === "lore") {
    return "thematic"
  }
  if (source === "plot_thread" || target === "plot_thread") {
    return "plot_thread"
  }
  return "reference"
}

function useRemovalConfirmation() {
  const [open, setOpen] = useState(false)
  const pending = React.useRef<((accepted: boolean) => void) | null>(null)
  const confirmRemoval = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        if (pending.current) {
          resolve(false)
          return
        }
        pending.current = resolve
        setOpen(true)
      }),
    []
  )
  function finish(accepted: boolean) {
    pending.current?.(accepted)
    pending.current = null
    setOpen(false)
  }
  const removalDialog = (
    <Dialog
      onOpenChange={(visible) => {
        if (!visible) {
          finish(false)
        }
      }}
      open={open}
    >
      <DialogContent className="rounded-3xl">
        <DialogHeader>
          <DialogTitle>删除所选内容？</DialogTitle>
          <DialogDescription>删除元素会一并删除它的草稿和连接。删除后无法恢复。</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => finish(false)} variant="outline">
            取消
          </Button>
          <Button onClick={() => finish(true)} variant="destructive">
            删除
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
  return { confirmRemoval, removalDialog }
}

function PremisePrompt({
  premiseText,
  setPremiseText,
  isCreatingPremise,
  handleCreatePremise,
}: {
  premiseText: string
  setPremiseText: (value: string) => void
  isCreatingPremise: boolean
  handleCreatePremise: () => void
}) {
  return (
    <div className="absolute inset-0 z-10 flex overflow-y-auto p-3">
      <div
        className="m-auto w-full min-w-0 max-w-md space-y-4 rounded-3xl bg-background p-5 shadow-md sm:p-7"
        data-tour="premise-card"
      >
        <div className="flex items-center gap-2">
          <div className="rounded-xl bg-ai-soft p-2 text-primary">
            <Sparkles className="h-4 w-4" />
          </div>
          <h2 className="font-semibold text-lg">先写下一个想法</h2>
        </div>
        <p className="text-muted-foreground text-sm leading-relaxed">
          用一两句话写下故事梗概，再逐步展开成幕、章节和场景。也可以从上方直接添加元素。
        </p>
        <Textarea
          aria-label="故事梗概"
          className="min-h-28 resize-y rounded-xl border-0 bg-muted leading-6"
          onChange={(e) => setPremiseText(e.target.value)}
          placeholder="一位灯塔守望者发现，她引导靠岸的船都来自一百年前…"
          rows={3}
          value={premiseText}
        />
        <Button
          className="w-full"
          disabled={isCreatingPremise || !premiseText.trim()}
          onClick={handleCreatePremise}
          type="button"
        >
          {isCreatingPremise ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-2 h-4 w-4" />
          )}
          创建故事梗概
        </Button>
      </div>
    </div>
  )
}

// Main Canvas Component
function StoryCanvas() {
  const { projectId } = Route.useParams()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const tour = useTour("openwrite-tour-canvas-v1")

  const { resolvedTheme } = useTheme()
  const canvasRef = React.useRef<HTMLDivElement>(null)
  const { confirmRemoval, removalDialog } = useRemovalConfirmation()

  // Load graph data from API
  const {
    data: graphNodes = emptyNodes,
    isLoading: nodesLoading,
    isError: nodesError,
    refetch: loadNodes,
  } = useQuery({
    queryKey: ["graph-nodes", projectId],
    queryFn: async () => await api.graph.listNodes(projectId),
  })

  const {
    data: graphConnections = emptyConnections,
    isError: connectionsError,
    refetch: loadConnections,
  } = useQuery({
    queryKey: ["graph-connections", projectId],
    queryFn: async () => await api.graph.listConnections(projectId),
  })

  // Characters available to link into character nodes
  const { data: characters = [] } = useQuery({
    queryKey: ["characters", projectId],
    queryFn: async () => await api.characters.list(projectId),
  })

  // Convert graph nodes to ReactFlow nodes (memoized to prevent infinite loops)
  const flowNodes = useMemo(() => {
    const flowNodeList = graphNodes.map((node) => {
      const visualProps = api.graph.parseVisualProperties(node.visualProperties) ?? {}
      const metadata = (api.graph.parseMetadata(node.metadata) ?? {}) as Record<string, unknown>
      return {
        id: node.id,
        type: "storyNode",
        position: { x: node.positionX, y: node.positionY },
        data: {
          graphNodeId: node.id,
          nodeType: node.nodeType,
          subType: node.subType,
          label: node.title,
          description: node.description || "",
          color: visualProps.color || "bg-blue-500",
          size: visualProps.size || "medium",
          icon: visualProps.icon || "📝",
          shape: visualProps.shape || "rectangle",
          goals: typeof metadata.goals === "string" ? metadata.goals : "",
          conflict: typeof metadata.conflict === "string" ? metadata.conflict : "",
          notes: typeof metadata.notes === "string" ? metadata.notes : "",
          linkedCharacterId:
            typeof metadata.linkedCharacterId === "string" ? metadata.linkedCharacterId : null,
          characters: [],
          themes: [],
          elementType: storyElementType(node.subType),
        },
      }
    })

    return flowNodeList
  }, [graphNodes])

  // Convert graph connections to ReactFlow edges (memoized to prevent infinite loops)
  const flowEdges = useMemo(
    () =>
      graphConnections.map((conn) => {
        const style =
          CONNECTION_EDGE_STYLES[conn.connectionType] ?? CONNECTION_EDGE_STYLES.reference
        return {
          id: conn.id,
          source: conn.sourceNodeId,
          target: conn.targetNodeId,
          type: "smoothstep",
          animated: style.animated,
          label: style.label,
          style: { stroke: style.stroke, strokeWidth: 2 },
          labelStyle: { fontSize: 10, fill: style.stroke },
        }
      }),
    [graphConnections]
  )

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)
  const [selectedNode, setSelectedNode] = useState<StoryNode | null>(null)
  const [isDetailPaneOpen, setIsDetailPaneOpen] = useState(false)
  const { screenToFlowPosition, zoomIn, zoomOut, fitView } = useReactFlow()
  const hasNodes = nodes.length > 0
  React.useEffect(() => {
    if (!hasNodes) {
      return
    }
    const frame = requestAnimationFrame(() => fitView({ padding: 0.2, maxZoom: 1.1 }))
    return () => cancelAnimationFrame(frame)
  }, [hasNodes, fitView])

  // Handle node edit functionality
  const handleNodeEdit = useCallback((node: StoryNode) => {
    setSelectedNode(node)
    setIsDetailPaneOpen(true)
  }, [])

  // Keep empty results in sync too, including deletion of the last node or link.
  React.useEffect(() => setNodes(flowNodes), [flowNodes, setNodes])
  React.useEffect(() => setEdges(flowEdges), [flowEdges, setEdges])

  // A node created via the menu lands in local state only after the refetch;
  // open its detail pane once it appears rather than racing the invalidation.
  const pendingSelectIdRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (!pendingSelectIdRef.current) {
      return
    }
    const created = flowNodes.find((node) => node.id === pendingSelectIdRef.current)
    if (created) {
      setSelectedNode(created)
      setIsDetailPaneOpen(true)
      pendingSelectIdRef.current = null
    }
  }, [flowNodes])

  // Handle node selection (sidebar only opens via edit button)
  const onNodeClick = useCallback((_: React.MouseEvent, node: StoryNode) => {
    setSelectedNode(node)
  }, [])

  // Update node position mutation
  const updateNodePositionMutation = useMutation({
    mutationFn: async ({
      nodeId,
      positionX,
      positionY,
    }: {
      nodeId: string
      positionX: number
      positionY: number
    }) => await api.graph.updateNodePosition(projectId, nodeId, positionX, positionY),
    onError: (_error: Error) => {
      toast.error("位置保存失败，请重新拖动。")
    },
  })

  // Create connection mutation
  const createConnectionMutation = useMutation({
    mutationFn: async (params: {
      sourceNodeId: string
      targetNodeId: string
      connectionType?: ConnectionType
    }) =>
      await api.graph.createConnection(projectId, {
        sourceNodeId: params.sourceNodeId,
        targetNodeId: params.targetNodeId,
        connectionType: params.connectionType || "story_flow",
        connectionStrength: 1,
        metadata: api.graph.stringifyMetadata({}),
      }),
    onSuccess: () => {
      // Refresh connections data after creation
      queryClient.invalidateQueries({ queryKey: ["graph-connections", projectId] })
    },
    onError: (_error: Error) => {
      toast.error("连接失败，请重试。")
    },
  })

  // Delete connection mutation
  const deleteConnectionMutation = useMutation({
    mutationFn: async (connectionId: string) =>
      await api.graph.deleteConnection(projectId, connectionId),
    onSuccess: () => {
      // Refresh connections data after deletion
      queryClient.invalidateQueries({ queryKey: ["graph-connections", projectId] })
    },
    onError: (_error: Error) => {
      toast.error("连接删除失败，请重试。")
      setEdges(flowEdges)
    },
  })

  // Delete node mutation
  const deleteNodeMutation = useMutation({
    mutationFn: async (nodeId: string) => await api.graph.deleteNode(projectId, nodeId),
    onSuccess: () => {
      // Refresh both nodes and connections data after deletion
      queryClient.invalidateQueries({ queryKey: ["graph-nodes", projectId] })
      queryClient.invalidateQueries({ queryKey: ["graph-connections", projectId] })
    },
    onError: () => {
      setNodes(flowNodes)
      setEdges(flowEdges)
      toast.error("删除失败，请稍后重试。")
    },
  })

  // ---------------------------------------------------------------------
  // Auto-layout: dagre tree over all nodes/edges, applied locally and
  // persisted. Runs on demand (View menu) and after every expansion.
  const applyAutoLayout = useCallback(() => {
    if (graphNodes.length === 0) {
      return
    }
    const positions = computeTreeLayout(
      graphNodes.map((node) => ({ id: node.id })),
      graphConnections.map((conn) => ({ source: conn.sourceNodeId, target: conn.targetNodeId }))
    )

    setNodes((nds) =>
      nds.map((node) => {
        const position = positions.get(node.id)
        return position ? { ...node, position } : node
      })
    )
    for (const [nodeId, position] of positions) {
      updateNodePositionMutation.mutate({
        nodeId,
        positionX: position.x,
        positionY: position.y,
      })
    }
    window.setTimeout(() => fitView({ padding: 0.2, duration: 400 }), 50)
  }, [graphNodes, graphConnections, setNodes, updateNodePositionMutation, fitView])

  // Layout must wait for the refetched nodes/edges to land in this render
  const pendingLayoutRef = React.useRef(false)
  React.useEffect(() => {
    if (pendingLayoutRef.current && graphNodes.length > 0) {
      pendingLayoutRef.current = false
      applyAutoLayout()
    }
  }, [graphNodes, applyAutoLayout])

  // ---------------------------------------------------------------------
  // Expand a story element into its next structural level via AI
  const expandToastRef = React.useRef<string | number | undefined>(undefined)
  const expandingRef = React.useRef(false)

  const expandNodeMutation = useMutation({
    mutationFn: async ({
      graphNodeId,
      instructions,
    }: {
      graphNodeId: string
      instructions?: string
    }) => await api.graph.expandNode(projectId, graphNodeId, { instructions }),
    onMutate: () => {
      expandingRef.current = true
      expandToastRef.current = toast.loading("正在扩展故事元素…")
    },
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["graph-nodes", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["graph-connections", projectId] }),
      ])
      pendingLayoutRef.current = true
      toast.success(`已添加 ${result.nodes.length} 个关联元素`, {
        id: expandToastRef.current,
      })
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "no_provider") {
        toast.error("连接 AI 服务后即可扩展故事元素。", {
          id: expandToastRef.current,
          action: {
            label: "去设置",
            onClick: () => navigate({ to: "/dashboard/ai" }),
          },
        })
        return
      }
      toast.error(error instanceof Error ? error.message : "故事元素扩展失败", {
        id: expandToastRef.current,
      })
    },
    onSettled: () => {
      expandingRef.current = false
    },
  })
  const { mutate: expandNode } = expandNodeMutation

  // ✨ opens a small dialog so the writer can steer the expansion (optional
  // guidance passes through as `instructions` to the expand endpoint)
  const [expandTarget, setExpandTarget] = useState<{ id: string; label: string } | null>(null)
  const [expandGuidance, setExpandGuidance] = useState("")

  const handleNodeExpand = useCallback((graphNodeId: string, label: string) => {
    if (expandingRef.current) {
      toast.info("已有扩展任务正在进行…")
      return
    }
    setExpandTarget({ id: graphNodeId, label })
  }, [])

  const confirmExpand = useCallback(() => {
    if (!expandTarget) {
      return
    }
    const instructions = expandGuidance.trim()
    expandNode({ graphNodeId: expandTarget.id, instructions: instructions || undefined })
    setExpandTarget(null)
    setExpandGuidance("")
  }, [expandTarget, expandGuidance, expandNode])

  // ---------------------------------------------------------------------
  // Promote a chapter node into a real manuscript chapter
  const promoteNodeMutation = useMutation({
    scope: { id: `canvas-edit-${projectId}` },
    mutationFn: async (graphNodeId: string) => await api.graph.promoteNode(projectId, graphNodeId),
    onSuccess: async (result) => {
      queryClient.invalidateQueries({ queryKey: ["chapters", projectId] })
      queryClient.invalidateQueries({ queryKey: ["project", projectId] })
      await queryClient.invalidateQueries({ queryKey: ["graph-nodes", projectId] })
      if (result.alreadyPromoted) {
        toast.info("此章节已在正文中。", {
          action: {
            label: "打开写作页",
            onClick: () => navigate({ to: "/projects/$projectId/write", params: { projectId } }),
          },
        })
        return
      }
      toast.success("章节已添加到正文。", {
        action: {
          label: "打开写作页",
          onClick: () => navigate({ to: "/projects/$projectId/write", params: { projectId } }),
        },
      })
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "章节添加到正文失败")
    },
  })

  // ---------------------------------------------------------------------
  // First-run premise capture: one sentence in, a story map out
  const [premiseText, setPremiseText] = useState("")
  const [isCreatingPremise, setIsCreatingPremise] = useState(false)

  const handleCreatePremise = useCallback(async () => {
    const text = premiseText.trim()
    if (!text) {
      return
    }
    setIsCreatingPremise(true)
    try {
      const chars = Array.from(text)
      const title = chars.length > 60 ? `${chars.slice(0, 57).join("")}…` : text
      await api.graph.createNode(projectId, {
        nodeType: "story_element",
        subType: "premise",
        title,
        description: text,
        positionX: 0,
        positionY: 0,
        visualProperties: api.graph.stringifyVisualProperties({
          color: "bg-indigo-500",
          size: "medium",
          icon: "✨",
          shape: "rectangle",
        }),
      })
      await queryClient.invalidateQueries({ queryKey: ["graph-nodes", projectId] })
      setPremiseText("")
      toast.success("故事梗概已创建，点击它的 ✨ 按钮可扩展为幕。")
    } catch {
      toast.error("故事梗概创建失败，请稍后重试。")
    } finally {
      setIsCreatingPremise(false)
    }
  }, [premiseText, projectId, queryClient])

  // Create StoryNode wrapper with edit + expand functionality
  const StoryNodeWithEdit = useCallback(
    (props: NodeProps<StoryNode>) => (
      <StoryNode {...props} onEdit={handleNodeEdit} onExpand={handleNodeExpand} />
    ),
    [handleNodeEdit, handleNodeExpand]
  )

  // Node types configuration
  const nodeTypes = useMemo(
    () => ({
      storyNode: StoryNodeWithEdit,
    }),
    [StoryNodeWithEdit]
  )

  // Handle edge connections - persist to database
  const onConnect = useCallback(
    (params: Connection) => {
      if (params.source && params.target && params.source !== params.target) {
        // Extract graph node IDs from React Flow node IDs
        const sourceNode = nodes.find((n) => n.id === params.source)
        const targetNode = nodes.find((n) => n.id === params.target)

        if (edges.some((link) => link.source === params.source && link.target === params.target)) {
          toast.info("这两个元素已经连接。")
          return
        }
        if (sourceNode?.data.graphNodeId && targetNode?.data.graphNodeId) {
          createConnectionMutation.mutate({
            sourceNodeId: sourceNode.data.graphNodeId,
            targetNodeId: targetNode.data.graphNodeId,
            connectionType: inferConnectionType(sourceNode.data.nodeType, targetNode.data.nodeType),
          })
        }
      }
    },
    [createConnectionMutation, edges, nodes]
  )

  // The server also removes the links attached to a deleted node.
  const onDelete = useCallback(
    ({ nodes: removed, edges: links }: { nodes: StoryNode[]; edges: Edge[] }) => {
      const ids = new Set(removed.map((node) => node.id))
      for (const link of links) {
        if (!(ids.has(link.source) || ids.has(link.target))) {
          deleteConnectionMutation.mutate(link.id)
        }
      }
      for (const id of ids) {
        deleteNodeMutation.mutate(id)
      }
      if (removed.length) {
        setSelectedNode(null)
        setIsDetailPaneOpen(false)
      }
    },
    [deleteConnectionMutation, deleteNodeMutation]
  )

  const onNodeDragStop = useCallback(
    (_event: MouseEvent | TouchEvent, _node: StoryNode, moved: StoryNode[]) => {
      for (const node of moved) {
        updateNodePositionMutation.mutate({
          nodeId: node.data.graphNodeId,
          positionX: Math.round(node.position.x),
          positionY: Math.round(node.position.y),
        })
      }
    },
    [updateNodePositionMutation]
  )

  // Track node creation state
  const [isCreatingNode, setIsCreatingNode] = React.useState(false)

  // Utility functions for graph node creation
  const getNodeConfig = useCallback((type: GraphNodeType, subType?: string) => {
    // Use existing nodeConfigs for story elements
    if (type === "story_element" && subType && nodeConfigs[subType as keyof typeof nodeConfigs]) {
      return {
        color: nodeConfigs[subType as keyof typeof nodeConfigs].color,
        icon:
          typeof nodeConfigs[subType as keyof typeof nodeConfigs].icon === "string"
            ? nodeConfigs[subType as keyof typeof nodeConfigs].icon
            : "📄", // fallback for JSX icons
        label: nodeConfigs[subType as keyof typeof nodeConfigs].label,
        shape: "rectangle",
      }
    }

    // Default configs for other node types
    const defaultConfigs: Record<
      string,
      { color: string; icon: string; label: string; shape: string }
    > = {
      character: { color: "bg-blue-500", icon: "👤", label: "角色", shape: "circle" },
      location: { color: "bg-green-500", icon: "🏰", label: "地点", shape: "rectangle" },
      lore: { color: "bg-purple-500", icon: "📜", label: "世界观", shape: "circle" },
      plot_thread: { color: "bg-red-500", icon: "🎯", label: "情节线", shape: "diamond" },
    }

    return (
      defaultConfigs[type] || {
        color: "bg-gray-500",
        icon: "⭐",
        label: "节点",
        shape: "rectangle",
      }
    )
  }, [])

  const getNodeTitle = useCallback(
    (nodeType: GraphNodeType, config: ReturnType<typeof getNodeConfig>) => {
      if (nodeType === "character") {
        return "选择角色"
      }
      return `新建${config.label}`
    },
    []
  )

  const getNodeDescription = useCallback((nodeType: GraphNodeType) => {
    if (nodeType === "character") {
      return "选择一个已有角色放入故事地图"
    }
    return ""
  }, [])

  const getNodeMetadata = useCallback((nodeType: GraphNodeType) => {
    if (nodeType === "character") {
      // Character nodes store which existing character they represent
      return api.graph.stringifyMetadata({
        linkedCharacterId: null, // Will be set when user selects a character
        isPlaceholder: true, // Indicates this node needs character selection
      })
    }
  }, [])

  const getNodeVisualProperties = useCallback(
    (config: ReturnType<typeof getNodeConfig>) =>
      api.graph.stringifyVisualProperties({
        color: config.color,
        size: "medium",
        icon: config.icon,
        shape: config.shape,
      }),
    []
  )

  // Create new graph node (supports all types!)
  const createGraphNode = useCallback(
    async (nodeType: GraphNodeType, subType?: string) => {
      const rect = canvasRef.current?.getBoundingClientRect()
      if (!rect) {
        return
      }
      const center = screenToFlowPosition({
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      })
      const position = { x: Math.round(center.x - 116), y: Math.round(center.y - 60) }
      while (
        nodes.some(
          (node) =>
            Math.abs(node.position.x - position.x) < 32 &&
            Math.abs(node.position.y - position.y) < 32
        )
      ) {
        position.x += 40
        position.y += 40
      }

      const config = getNodeConfig(nodeType, subType)

      try {
        setIsCreatingNode(true)

        // Create via API
        const result = await api.graph.createNode(projectId, {
          nodeType,
          subType: subType === "plot-point" ? "plot_point" : subType,
          title: getNodeTitle(nodeType, config),
          description: getNodeDescription(nodeType),
          positionX: position.x,
          positionY: position.y,
          visualProperties: getNodeVisualProperties(config),
          metadata: getNodeMetadata(nodeType),
        })

        if (result && "id" in result) {
          pendingSelectIdRef.current = result.id
          await queryClient.invalidateQueries({ queryKey: ["graph-nodes", projectId] })
        }
      } catch {
        toast.error("添加失败，请重试。")
      } finally {
        setIsCreatingNode(false)
      }
    },
    [
      screenToFlowPosition,
      nodes,
      projectId,
      queryClient,
      getNodeConfig,
      getNodeTitle,
      getNodeDescription,
      getNodeMetadata,
      getNodeVisualProperties,
    ]
  )

  // Track loading state for all graph operations
  const isGraphOperationPending = React.useMemo(
    () =>
      updateNodePositionMutation.isPending ||
      createConnectionMutation.isPending ||
      deleteConnectionMutation.isPending ||
      deleteNodeMutation.isPending ||
      isCreatingNode,
    [
      updateNodePositionMutation.isPending,
      createConnectionMutation.isPending,
      deleteConnectionMutation.isPending,
      deleteNodeMutation.isPending,
      isCreatingNode,
    ]
  )

  // Update selected node (local React Flow state only)
  const updateSelectedNode = useCallback(
    (updates: Partial<StoryNodeData>) => {
      if (!selectedNode) {
        return
      }

      setNodes((nds) =>
        nds.map((node) =>
          node.id === selectedNode.id ? { ...node, data: { ...node.data, ...updates } } : node
        )
      )
      setSelectedNode((prev) => (prev ? { ...prev, data: { ...prev.data, ...updates } } : null))
    },
    [selectedNode, setNodes]
  )

  // Persist node detail edits to the API
  const updateNodeMutation = useMutation({
    scope: { id: `canvas-edit-${projectId}` },
    mutationFn: async ({ nodeId, data }: { nodeId: string; data: StoryNodeData }) =>
      await api.graph.updateNode(projectId, nodeId, {
        title: data.label,
        description: data.description,
        visualProperties: api.graph.stringifyVisualProperties({
          color: data.color,
          size: data.size,
          icon: data.icon,
          shape: data.shape,
        }),
        metadata: api.graph.stringifyMetadata({
          // Preserve links such as promotedChapterId, including after editing a promoted chapter.
          ...api.graph.parseMetadata(
            queryClient
              .getQueryData<GraphNode[]>(["graph-nodes", projectId])
              ?.find((node) => node.id === nodeId)?.metadata
          ),
          goals: data.goals,
          conflict: data.conflict,
          notes: data.notes,
          linkedCharacterId: data.linkedCharacterId,
          isPlaceholder: data.nodeType === "character" && !data.linkedCharacterId,
        }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["graph-nodes", projectId] }),
    onError: () => {
      toast.error("更改保存失败，请重试。")
    },
  })

  // Save the selected node's current detail fields (call on blur / select change)
  const persistNodeData = useCallback(
    (data: StoryNodeData) => {
      if (!data.label.trim()) {
        toast.error("请填写标题。")
        return
      }
      if (data.graphNodeId) {
        updateNodeMutation.mutate({ nodeId: data.graphNodeId, data })
      }
    },
    [updateNodeMutation]
  )

  const persistSelectedNode = useCallback(() => {
    if (selectedNode) {
      persistNodeData(selectedNode.data)
    }
  }, [selectedNode, persistNodeData])

  // Delete selected node
  const deleteSelectedNode = useCallback(() => {
    if (!selectedNode) {
      return
    }

    // Get the graph node ID from the selected node data
    const graphNodeId = selectedNode.data.graphNodeId
    if (graphNodeId) {
      deleteNodeMutation.mutate(graphNodeId)
    }

    setSelectedNode(null)
    setIsDetailPaneOpen(false)
  }, [selectedNode, deleteNodeMutation])

  return (
    <div className="flex h-full min-w-0 flex-col p-2.5 sm:px-5">
      <header className="flex flex-wrap items-center justify-between gap-2 px-1 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <h1 className="font-bold text-3xl tracking-tight">构思</h1>
          <span className="text-muted-foreground text-sm">
            {nodes.length} 个元素 · {edges.length} 条连接
          </span>
          {selectedNode && (
            <button
              className="min-w-0 max-w-40 truncate text-primary text-sm"
              onClick={() => setIsDetailPaneOpen(true)}
              title={selectedNode.data.label}
              type="button"
            >
              {selectedNode.data.label}
            </button>
          )}
        </div>
        <Menubar className="h-auto max-w-full flex-wrap rounded-2xl border-0 bg-muted shadow-none [&_[data-slot=menubar-trigger]]:rounded-xl">
          <MenubarMenu>
            <MenubarTrigger
              className="gap-1 bg-primary px-3 text-primary-foreground focus:bg-primary/90 focus:text-primary-foreground"
              data-tour="canvas-elements"
              disabled={isCreatingNode || nodesLoading || nodesError}
            >
              <Plus className="size-4" />
              添加元素
            </MenubarTrigger>
            <MenubarContent className="max-h-[var(--radix-menubar-content-available-height)] overflow-y-auto rounded-xl">
              <MenubarItem onClick={() => createGraphNode("story_element", "premise")}>
                <Sparkles />
                新建故事梗概
              </MenubarItem>
              <MenubarItem onClick={() => createGraphNode("story_element", "act")}>
                <Layers className="mr-2 h-4 w-4" />
                新建幕
              </MenubarItem>
              <MenubarItem onClick={() => createGraphNode("story_element", "chapter")}>
                <Square className="mr-2 h-4 w-4" />
                新建章节
              </MenubarItem>
              <MenubarItem onClick={() => createGraphNode("story_element", "scene")}>
                <Circle className="mr-2 h-4 w-4" />
                新建场景
              </MenubarItem>
              <MenubarItem onClick={() => createGraphNode("story_element", "beat")}>
                <Triangle className="mr-2 h-4 w-4" />
                新建节拍
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={() => createGraphNode("story_element", "plot-point")}>
                <Target className="mr-2 h-4 w-4" />
                新建情节点
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={() => createGraphNode("character")}>
                <UserRound className="mr-2 h-4 w-4" />
                新建角色
              </MenubarItem>
              <MenubarItem onClick={() => createGraphNode("location")}>
                <MapPin className="mr-2 h-4 w-4" />
                新建地点
              </MenubarItem>
              <MenubarItem onClick={() => createGraphNode("lore")}>
                <FileText className="mr-2 h-4 w-4" />
                新建世界观条目
              </MenubarItem>
              <MenubarItem onClick={() => createGraphNode("plot_thread")}>
                <Target className="mr-2 h-4 w-4" />
                新建情节线
              </MenubarItem>
            </MenubarContent>
          </MenubarMenu>

          <MenubarMenu>
            <MenubarTrigger>视图</MenubarTrigger>
            <MenubarContent className="max-h-[var(--radix-menubar-content-available-height)] overflow-y-auto rounded-xl">
              <MenubarItem onClick={() => zoomIn()}>
                <ZoomIn className="mr-2 h-4 w-4" />
                放大
              </MenubarItem>
              <MenubarItem onClick={() => zoomOut()}>
                <ZoomOut className="mr-2 h-4 w-4" />
                缩小
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={() => fitView()}>
                <FileText className="mr-2 h-4 w-4" />
                适应画布
              </MenubarItem>
              <MenubarItem onClick={applyAutoLayout}>
                <Network className="mr-2 h-4 w-4" />
                自动布局
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={tour.start}>
                <Sparkles className="mr-2 h-4 w-4" />
                查看使用引导
              </MenubarItem>
            </MenubarContent>
          </MenubarMenu>

          <MenubarMenu>
            <MenubarTrigger>编辑</MenubarTrigger>
            <MenubarContent className="max-h-[var(--radix-menubar-content-available-height)] overflow-y-auto rounded-xl">
              <MenubarItem disabled>
                <Undo2 className="mr-2 h-4 w-4" />
                撤销
              </MenubarItem>
              <MenubarItem disabled>
                <Redo2 className="mr-2 h-4 w-4" />
                重做
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem disabled={!selectedNode} onClick={() => setIsDetailPaneOpen(true)}>
                编辑所选元素
              </MenubarItem>
              <MenubarItem
                disabled={!selectedNode}
                onClick={async () => {
                  if (await confirmRemoval()) {
                    deleteSelectedNode()
                  }
                }}
                variant="destructive"
              >
                删除所选元素
              </MenubarItem>
            </MenubarContent>
          </MenubarMenu>

          {/* Loading indicator */}
          {isGraphOperationPending && (
            <div className="ml-auto flex items-center px-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            </div>
          )}
        </Menubar>
      </header>

      <div
        className="relative min-h-0 flex-1 overflow-hidden rounded-3xl bg-muted/60"
        ref={canvasRef}
      >
        <ReactFlow
          colorMode={resolvedTheme === "dark" ? "dark" : "light"}
          defaultEdgeOptions={{
            animated: true,
            type: "smoothstep",
          }}
          deleteKeyCode={["Backspace", "Delete"]}
          edges={edges}
          fitView
          nodes={nodes}
          nodeTypes={nodeTypes}
          onBeforeDelete={confirmRemoval}
          onConnect={onConnect}
          onDelete={onDelete}
          onEdgeClick={() => setSelectedNode(null)}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          onNodeDoubleClick={(_, node) => handleNodeEdit(node)}
          onNodeDragStop={onNodeDragStop}
          onNodesChange={onNodesChange}
          onPaneClick={() => setSelectedNode(null)}
          snapGrid={[20, 20]}
          snapToGrid
        >
          {nodes.length > 0 && (
            <Controls className="overflow-hidden rounded-xl" position="bottom-right" />
          )}
          <Background gap={20} size={1} variant={BackgroundVariant.Dots} />
        </ReactFlow>
        {(nodesError || connectionsError) && (
          <div className="absolute top-3 left-1/2 z-10 flex max-w-full -translate-x-1/2 items-center gap-2 rounded-2xl bg-background px-4 text-sm shadow-sm">
            画布读取失败
            <Button
              onClick={() => {
                loadNodes()
                loadConnections()
              }}
              variant="ghost"
            >
              重试
            </Button>
          </div>
        )}
        {!(nodesLoading || nodesError || connectionsError) && graphNodes.length === 0 && (
          <PremisePrompt
            handleCreatePremise={handleCreatePremise}
            isCreatingPremise={isCreatingPremise}
            premiseText={premiseText}
            setPremiseText={setPremiseText}
          />
        )}
      </div>

      {removalDialog}
      {/* First-visit walkthrough; replayable via View → Show guide */}
      <GuidedTour
        onFinish={tour.finish}
        open={tour.open && !nodesLoading}
        steps={CANVAS_TOUR_STEPS}
      />

      {/* Expansion guidance dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setExpandTarget(null)
            setExpandGuidance("")
          }
        }}
        open={Boolean(expandTarget)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 pr-5 [overflow-wrap:anywhere]">
              <Sparkles className="h-4 w-4" />
              扩展“{expandTarget?.label}”
            </DialogTitle>
            <DialogDescription>
              AI 会将此元素拆分为下一层故事结构，并在画布上自动建立连接。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label className="font-medium text-sm" htmlFor="expand-guidance">
              扩展要求 <span className="font-normal text-muted-foreground">（可选）</span>
            </Label>
            <Textarea
              className="min-h-[72px] resize-none"
              id="expand-guidance"
              onChange={(e) => setExpandGuidance(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  confirmExpand()
                }
              }}
              placeholder="控制扩展方向，例如“基调更黑暗，分为五章，以一次背叛收尾”"
              rows={3}
              value={expandGuidance}
            />
            <p className="text-muted-foreground text-xs">按 Enter 开始扩展，Shift+Enter 换行。</p>
          </div>
          <DialogFooter>
            <Button onClick={confirmExpand} type="button">
              <Sparkles className="mr-2 h-4 w-4" />
              开始扩展
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail Pane */}
      <Sheet onOpenChange={setIsDetailPaneOpen} open={isDetailPaneOpen}>
        <SheetContent className="w-full overflow-y-auto px-3 pb-8 sm:max-w-lg sm:px-5 [&>div]:shrink-0 [&_textarea]:resize-y">
          {selectedNode && (
            <>
              <SheetHeader className="px-2 pb-4">
                <SheetTitle className="flex items-center gap-3 text-xl">
                  <div className={`rounded-lg p-2 text-white ${selectedNode.data.color}`}>
                    {nodePresentation(selectedNode.data).icon}
                  </div>
                  编辑{nodePresentation(selectedNode.data).label}
                </SheetTitle>
                <SheetDescription className="text-base">
                  编辑后，点击其他位置即可保存。
                </SheetDescription>
              </SheetHeader>

              <div className="px-2">
                <Tabs className="w-full" defaultValue="overview">
                  <TabsList
                    className={`grid h-12 w-full ${
                      selectedNode.data.nodeType === "story_element" ? "grid-cols-4" : "grid-cols-3"
                    }`}
                  >
                    <TabsTrigger className="text-sm" value="overview">
                      概览
                    </TabsTrigger>
                    <TabsTrigger className="text-sm" value="story">
                      故事
                    </TabsTrigger>
                    {selectedNode.data.nodeType === "story_element" && (
                      <TabsTrigger className="text-sm" value="writing">
                        写作
                      </TabsTrigger>
                    )}
                    <TabsTrigger className="text-sm" value="connections">
                      关联
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent className="space-y-5 px-1" value="overview">
                    {selectedNode.data.nodeType === "character" && (
                      <div className="space-y-2">
                        <Label className="font-medium text-sm">关联角色</Label>
                        <Select
                          onValueChange={(characterId) => {
                            const character = characters.find((c) => c.id === characterId)
                            if (!character) {
                              return
                            }
                            updateSelectedNode({
                              label: character.name,
                              linkedCharacterId: character.id,
                            })
                            persistNodeData({
                              ...selectedNode.data,
                              label: character.name,
                              linkedCharacterId: character.id,
                            })
                          }}
                          value={selectedNode.data.linkedCharacterId ?? ""}
                        >
                          <SelectTrigger className="h-11 w-full">
                            <SelectValue placeholder="选择角色" />
                          </SelectTrigger>
                          <SelectContent>
                            {characters.map((character) => (
                              <SelectItem key={character.id} value={character.id}>
                                {character.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {characters.length === 0 && (
                          <p className="text-muted-foreground text-xs">
                            还没有角色，请先在设定集中添加。
                          </p>
                        )}
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label className="font-medium text-sm" htmlFor="title">
                        标题
                      </Label>
                      <Input
                        className="h-11"
                        id="title"
                        onBlur={persistSelectedNode}
                        onChange={(e) => updateSelectedNode({ label: e.target.value })}
                        value={selectedNode.data.label}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="font-medium text-sm" htmlFor="description">
                        描述
                      </Label>
                      <Textarea
                        className="min-h-[90px] resize-none"
                        id="description"
                        onBlur={persistSelectedNode}
                        onChange={(e) => updateSelectedNode({ description: e.target.value })}
                        placeholder="描述这个故事元素…"
                        rows={3}
                        value={selectedNode.data.description}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="font-medium text-sm" htmlFor="color">
                        配色
                      </Label>
                      <Select
                        onValueChange={(color) => {
                          updateSelectedNode({ color })
                          persistNodeData({ ...selectedNode.data, color })
                        }}
                        value={selectedNode.data.color}
                      >
                        <SelectTrigger className="h-11 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="bg-blue-500">💙 蓝色</SelectItem>
                          <SelectItem value="bg-green-500">💚 绿色</SelectItem>
                          <SelectItem value="bg-yellow-500">💛 黄色</SelectItem>
                          <SelectItem value="bg-purple-500">💜 紫色</SelectItem>
                          <SelectItem value="bg-red-500">❤️ 红色</SelectItem>
                          <SelectItem value="bg-pink-500">💖 粉色</SelectItem>
                          <SelectItem value="bg-indigo-500">💙 靛蓝色</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </TabsContent>

                  <TabsContent className="space-y-5 px-1" value="story">
                    <div className="space-y-2">
                      <Label className="font-medium text-sm" htmlFor="goals">
                        目标
                      </Label>
                      <Textarea
                        className="min-h-[80px] resize-none"
                        id="goals"
                        onBlur={persistSelectedNode}
                        onChange={(e) => updateSelectedNode({ goals: e.target.value })}
                        placeholder="角色在这一部分想要实现什么？"
                        rows={3}
                        value={selectedNode.data.goals}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="font-medium text-sm" htmlFor="conflict">
                        冲突
                      </Label>
                      <Textarea
                        className="min-h-[80px] resize-none"
                        id="conflict"
                        onBlur={persistSelectedNode}
                        onChange={(e) => updateSelectedNode({ conflict: e.target.value })}
                        placeholder="会出现哪些阻碍、挑战或紧张关系？"
                        rows={3}
                        value={selectedNode.data.conflict}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="font-medium text-sm" htmlFor="notes">
                        笔记与灵感
                      </Label>
                      <Textarea
                        className="min-h-[100px] resize-none"
                        id="notes"
                        onBlur={persistSelectedNode}
                        onChange={(e) => updateSelectedNode({ notes: e.target.value })}
                        placeholder="补充笔记、灵感与创意…"
                        rows={4}
                        value={selectedNode.data.notes}
                      />
                    </div>
                  </TabsContent>

                  {selectedNode.data.nodeType === "story_element" && (
                    <TabsContent className="px-1" value="writing">
                      <NodeWritingPanel
                        nodeId={selectedNode.data.graphNodeId}
                        projectId={projectId}
                      />
                    </TabsContent>
                  )}

                  <TabsContent className="space-y-5 px-1" value="connections">
                    <div className="space-y-2">
                      <Label className="font-medium text-sm">已关联元素</Label>
                      {graphConnections.filter(
                        (conn) =>
                          conn.sourceNodeId === selectedNode.data.graphNodeId ||
                          conn.targetNodeId === selectedNode.data.graphNodeId
                      ).length === 0 ? (
                        <div className="rounded-lg border bg-muted/20 p-3 text-muted-foreground text-sm">
                          暂无关联。将一个节点底部的连接点拖到另一个节点顶部即可建立关系；这些关联也会用于
                          AI 草稿生成。
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {graphConnections
                            .filter(
                              (conn) =>
                                conn.sourceNodeId === selectedNode.data.graphNodeId ||
                                conn.targetNodeId === selectedNode.data.graphNodeId
                            )
                            .map((conn) => {
                              const isOutgoing = conn.sourceNodeId === selectedNode.data.graphNodeId
                              const otherId = isOutgoing ? conn.targetNodeId : conn.sourceNodeId
                              const other = graphNodes.find((n) => n.id === otherId)
                              return (
                                <div
                                  className="flex items-center justify-between rounded-lg border bg-background p-2.5"
                                  key={conn.id}
                                >
                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-sm">
                                      {isOutgoing ? "→ " : "← "}
                                      {other?.title ?? "未知节点"}
                                    </div>
                                    <div className="text-muted-foreground text-xs">
                                      {graphNodeTypeLabels[other?.nodeType ?? ""] ??
                                        other?.nodeType}
                                    </div>
                                  </div>
                                  <Badge className="ml-2 shrink-0 text-xs" variant="outline">
                                    {connectionTypeLabels[conn.connectionType] ??
                                      conn.connectionType}
                                  </Badge>
                                </div>
                              )
                            })}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label className="font-medium text-sm">故事流向</Label>
                      <div className="rounded-lg border bg-background p-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary font-medium text-primary-foreground text-sm">
                            {
                              edges.filter(
                                (e) => e.source === selectedNode.id || e.target === selectedNode.id
                              ).length
                            }
                          </div>
                          <div>
                            <div className="font-medium text-sm">个关联</div>
                            <div className="text-muted-foreground text-xs">
                              与其他故事元素的连接
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </TabsContent>
                </Tabs>
              </div>

              {selectedNode.data.nodeType === "story_element" &&
                selectedNode.data.subType === "chapter" && (
                  <div className="border-t px-2 pt-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="font-medium text-sm">正文</h4>
                        <p className="mt-1 text-muted-foreground text-xs">
                          将此章节发送到正文编辑器
                        </p>
                      </div>
                      <Button
                        disabled={promoteNodeMutation.isPending}
                        onClick={() => promoteNodeMutation.mutate(selectedNode.data.graphNodeId)}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <BookPlus className="mr-2 h-4 w-4" />
                        添加到正文
                      </Button>
                    </div>
                  </div>
                )}

              <div className="border-t px-2 pt-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="font-medium text-sm">删除元素</h4>
                    <p className="mt-1 text-muted-foreground text-xs">删除后无法恢复</p>
                  </div>
                  <ConfirmDialog
                    cancelText="取消"
                    confirmText="删除"
                    description={`确定要删除“${selectedNode.data.label.slice(0, 50)}”吗？它的草稿和连接会一起删除，删除后无法恢复。`}
                    onConfirm={deleteSelectedNode}
                    title="删除故事元素"
                    variant="destructive"
                  >
                    <Button size="sm" variant="destructive">
                      删除元素
                    </Button>
                  </ConfirmDialog>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}

// Main component with React Flow Provider
function StoryCanvasPage() {
  const { projectId } = Route.useParams()
  return (
    <ReactFlowProvider key={projectId}>
      <StoryCanvas />
    </ReactFlowProvider>
  )
}
