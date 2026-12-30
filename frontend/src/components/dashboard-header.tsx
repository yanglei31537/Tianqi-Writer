import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Bell, BookOpen, Search } from "lucide-react"
import { type ReactNode, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"

function BookSearch() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const { data, isLoading, isError } = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.projects.list(),
    enabled: open,
  })
  const term = query.trim().toLocaleLowerCase()
  const matches = data?.filter((book) =>
    [book.title, book.genre, book.description, book.lastChapterTitle].some((field) =>
      field?.toLocaleLowerCase().includes(term)
    )
  )
  return (
    <Dialog
      onOpenChange={(show) => {
        setOpen(show)
        setQuery("")
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <Button
          aria-label="搜索书架"
          className="size-9 text-muted-foreground [&_svg]:size-[18px]"
          size="icon"
          title="搜索书架"
          variant="ghost"
        >
          <Search />
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-3 rounded-3xl">
        <DialogTitle>搜索书架</DialogTitle>
        <DialogDescription className="sr-only">
          按书名、题材、简介或最近章节查找作品
        </DialogDescription>
        <Input
          aria-label="搜索书架"
          onChange={(e) => setQuery(e.target.value)}
          placeholder="书名、题材、简介或最近章节"
          type="search"
          value={query}
        />
        <div className="max-h-[50dvh] overflow-y-auto text-muted-foreground text-sm">
          {isLoading && "正在读取书架…"}
          {isError && "暂时无法读取书架"}
          {matches?.length === 0 && (term ? "没有找到匹配的书" : "书架还是空的")}
          {matches?.map((book) => (
            <Link
              className="flex items-center gap-3 rounded-xl p-3 text-foreground hover:bg-muted focus-visible:bg-muted"
              key={book.id}
              onClick={() => setOpen(false)}
              params={{ projectId: book.id }}
              to="/projects/$projectId/write"
            >
              <BookOpen className="size-4 shrink-0 text-primary" />
              <span className="truncate">{book.title}</span>
            </Link>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default function DashboardHeader({
  title,
  children,
}: {
  title?: ReactNode
  children?: ReactNode
}) {
  const { isMobile, open } = useSidebar()
  return (
    <header className={cn("flex items-center gap-1", !title && "px-4 pt-4 sm:px-8")}>
      {(isMobile || !open) && (
        <SidebarTrigger aria-label="展开侧边栏" className="mr-1 size-9 text-muted-foreground" />
      )}
      {title}
      <div className="ml-auto flex items-center gap-0.5 sm:gap-1">
        <BookSearch />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label="通知"
              className="text-muted-foreground [&_svg]:size-[18px]"
              size="icon"
              title="通知"
              variant="ghost"
            >
              <Bell />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>通知</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <div className="p-4 text-center text-muted-foreground text-sm">暂无通知</div>
          </DropdownMenuContent>
        </DropdownMenu>
        {children}
      </div>
    </header>
  )
}
