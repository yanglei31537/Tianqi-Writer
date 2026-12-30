import { useNavigate } from "@tanstack/react-router"
import {
  BookOpenIcon,
  FileTextIcon,
  HomeIcon,
  PaletteIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react"
import { useEffect, useState } from "react"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command"

export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((isOpen) => !isOpen)
      }
    }

    document.addEventListener("keydown", down)
    return () => document.removeEventListener("keydown", down)
  }, [])

  const runCommand = (command: () => void) => {
    setOpen(false)
    command()
  }

  return (
    <CommandDialog onOpenChange={setOpen} open={open}>
      <CommandInput placeholder="输入命令或搜索…" />
      <CommandList>
        <CommandEmpty>没有找到结果。</CommandEmpty>

        <CommandGroup heading="导航">
          <CommandItem onSelect={() => runCommand(() => navigate({ to: "/dashboard" }))}>
            <HomeIcon />
            工作台
          </CommandItem>
          <CommandItem onSelect={() => runCommand(() => navigate({ to: "/dashboard/projects" }))}>
            <BookOpenIcon />
            项目
          </CommandItem>
          <CommandItem onSelect={() => runCommand(() => navigate({ to: "/dashboard/ai" }))}>
            <PaletteIcon />
            AI 服务
          </CommandItem>
          <CommandItem onSelect={() => runCommand(() => navigate({ to: "/dashboard/settings" }))}>
            <SettingsIcon />
            设置
          </CommandItem>
          <CommandItem onSelect={() => runCommand(() => navigate({ to: "/dashboard/team" }))}>
            <UsersIcon />
            团队
          </CommandItem>
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="操作">
          <CommandItem
            onSelect={() =>
              runCommand(() => {
                // This would typically trigger a new novel creation modal
              })
            }
          >
            <PlusIcon />
            创建新项目
          </CommandItem>
          <CommandItem
            onSelect={() =>
              runCommand(() => {
                // This would typically open a search modal
              })
            }
          >
            <SearchIcon />
            搜索项目
          </CommandItem>
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="快捷链接">
          <CommandItem onSelect={() => runCommand(() => window.open("/privacy", "_blank"))}>
            <FileTextIcon />
            隐私政策
          </CommandItem>
          <CommandItem onSelect={() => runCommand(() => window.open("/terms", "_blank"))}>
            <FileTextIcon />
            服务条款
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
