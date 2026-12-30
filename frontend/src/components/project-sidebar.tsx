import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  BrainCircuit,
  ChevronDown,
  ChevronRight,
  FileText,
  HardDrive,
  LibraryBig,
  PenTool,
  Plus,
  Scroll,
} from "lucide-react"
import { useState } from "react"
import { CharacterSidebarSection } from "@/components/character-sidebar-section"
import CodexModal from "@/components/codex-modal"
import { LocationSidebarSection } from "@/components/location-sidebar-section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Logo } from "@/components/ui/logo"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { api } from "@/lib/api"

interface ProjectSidebarProps {
  projectId: string
}

interface CollapsibleSectionProps {
  icon: React.ComponentType<{ className?: string }>
  isExpanded: boolean
  items: Array<{ id: string; name: string; role?: string; type?: string }>
  onOpenModal: (type: string, entry?: string) => void
  onToggle: () => void
  secondaryField: "role" | "type"
  sectionKey: string
  title: string
}

function CollapsibleSection({
  sectionKey,
  icon: Icon,
  title,
  items,
  isExpanded,
  onToggle,
  onOpenModal,
  secondaryField,
}: CollapsibleSectionProps) {
  return (
    <SidebarMenuItem>
      <Collapsible onOpenChange={onToggle} open={isExpanded}>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton>
            {isExpanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
            <Icon className="h-4 w-4" />
            <span>{title}</span>
            <Badge className="ml-auto" variant="secondary">
              {items.length}
            </Badge>
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="ml-6 space-y-1">
            <Button
              className="w-full justify-start text-muted-foreground"
              onClick={() => onOpenModal(sectionKey)}
              size="sm"
              variant="ghost"
            >
              <Plus className="h-4 w-4" />
              <span>新建</span>
            </Button>
            {items.map((item) => (
              <Button
                className="w-full justify-start"
                key={item.id}
                onClick={() => onOpenModal(sectionKey, item.name)}
                size="sm"
                variant="ghost"
              >
                <span className="truncate">{item.name}</span>
                <span className="ml-auto text-muted-foreground text-xs">
                  {item[secondaryField]}
                </span>
              </Button>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuItem>
  )
}

export function ProjectSidebar({ projectId }: ProjectSidebarProps) {
  const [isCodexModalOpen, setIsCodexModalOpen] = useState(false)
  const [codexModalConfig, setCodexModalConfig] = useState<{
    initialType?: string | null
    initialEntry?: string | null
  }>({})
  const [expandedCodexSections, setExpandedCodexSections] = useState<Record<string, boolean>>({
    characters: false,
    locations: false,
    lore: false,
    plot: false,
    notes: false,
  })

  // Fetch lore entries
  const { data: loreEntries = [] } = useQuery({
    queryKey: ["lore", projectId],
    queryFn: async () => {
      const result = await api.lore.list(projectId)
      return result.map((entry) => ({
        id: entry.id,
        name: entry.name,
        type: entry.type || "通用",
      }))
    },
  })

  // Fetch plot threads
  const { data: plotThreads = [] } = useQuery({
    queryKey: ["plot", projectId],
    queryFn: async () => {
      const result = await api.plot.list(projectId)
      return result.map((thread) => ({
        id: thread.id,
        name: thread.title,
        role: thread.status || "规划中",
      }))
    },
  })

  // For now, keeping notes as empty until there's a proper API endpoint
  // This could be extended to use lore entries with a specific type filter
  const notes: Array<{ id: string; name: string; role: string }> = []

  const toggleCodexSection = (section: string) => {
    setExpandedCodexSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }))
  }

  const openCodexModal = (type?: string, entry?: string) => {
    setCodexModalConfig({
      initialType: type || null,
      initialEntry: entry || null,
    })
    setIsCodexModalOpen(true)
  }

  return (
    <>
      <Sidebar side="left" variant="sidebar">
        <SidebarHeader>
          <div className="px-4 py-3">
            <Logo size="md" to="/dashboard" />
          </div>
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>作品结构</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild>
                    <Link params={{ projectId }} to="/projects/$projectId/write">
                      <PenTool />
                      <span>写作</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild>
                    <Link params={{ projectId }} to="/projects/$projectId/canvas">
                      <FileText />
                      <span>故事画布</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild>
                    <Link params={{ projectId }} to="/projects/$projectId/distill">
                      <BrainCircuit />
                      <span>小说蒸馏</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild>
                    <Link params={{ projectId }} to="/projects/$projectId/memory">
                      <LibraryBig />
                      <span>故事记忆</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarGroup>
            <SidebarGroupLabel>设定集</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {/* Characters */}
                <CharacterSidebarSection
                  isExpanded={expandedCodexSections.characters}
                  key="characters-section"
                  onOpenCodexModal={openCodexModal}
                  onToggle={() => toggleCodexSection("characters")}
                  projectId={projectId}
                />

                {/* Locations */}
                <LocationSidebarSection
                  isExpanded={expandedCodexSections.locations}
                  key="locations-section"
                  onOpenCodexModal={openCodexModal}
                  onToggle={() => toggleCodexSection("locations")}
                  projectId={projectId}
                />

                {/* Lore */}
                <CollapsibleSection
                  icon={Scroll}
                  isExpanded={expandedCodexSections.lore}
                  items={loreEntries}
                  onOpenModal={openCodexModal}
                  onToggle={() => toggleCodexSection("lore")}
                  secondaryField="type"
                  sectionKey="lore"
                  title="世界观"
                />

                {/* Plot Threads */}
                <CollapsibleSection
                  icon={FileText}
                  isExpanded={expandedCodexSections.plot}
                  items={plotThreads}
                  onOpenModal={openCodexModal}
                  onToggle={() => toggleCodexSection("plot")}
                  secondaryField="role"
                  sectionKey="plot"
                  title="情节线"
                />

                {/* Notes */}
                <CollapsibleSection
                  icon={FileText}
                  isExpanded={expandedCodexSections.notes}
                  items={notes}
                  onOpenModal={openCodexModal}
                  onToggle={() => toggleCodexSection("notes")}
                  secondaryField="role"
                  sectionKey="notes"
                  title="笔记与灵感"
                />
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter>
          <div className="flex items-center gap-2 px-4 py-3 text-muted-foreground text-sm">
            <HardDrive className="size-4" />
            <span>本地创作模式</span>
          </div>
        </SidebarFooter>
      </Sidebar>

      {/* Codex Modal */}
      <CodexModal
        initialEntry={codexModalConfig.initialEntry}
        initialType={codexModalConfig.initialType}
        isOpen={isCodexModalOpen}
        onClose={() => {
          setIsCodexModalOpen(false)
          setCodexModalConfig({})
        }}
        projectId={projectId}
      />
    </>
  )
}
