import { closeHistory } from "@tiptap/pm/history"
import { Fragment, Slice } from "@tiptap/pm/model"
import { Selection } from "@tiptap/pm/state"
import type { Editor } from "@tiptap/react"
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  ListTodo,
  Pilcrow,
  Quote,
  Redo2,
  SquareCode,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Toggle } from "@/components/ui/toggle"
import { VoiceInput } from "@/components/voice-input"

interface EditorToolbarProps {
  chapterId?: string
  editor: Editor
  projectId?: string
  voiceDisabled?: boolean
}

const HIGHLIGHT_COLORS = [
  { name: "黄色", value: "#fef08a" },
  { name: "绿色", value: "#bbf7d0" },
  { name: "蓝色", value: "#bfdbfe" },
  { name: "粉色", value: "#fbcfe8" },
  { name: "紫色", value: "#e9d5ff" },
]

const HEADINGS = [
  { level: 1, icon: Heading1, label: "一级标题" },
  { level: 2, icon: Heading2, label: "二级标题" },
  { level: 3, icon: Heading3, label: "三级标题" },
] as const

function ToolbarSeparator() {
  return (
    <Separator className="mx-1 shrink-0 data-[orientation=vertical]:h-4" orientation="vertical" />
  )
}

function HeadingMenu({ editor }: EditorToolbarProps) {
  const active = HEADINGS.find((h) => editor.isActive("heading", { level: h.level }))
  const ActiveIcon = active?.icon ?? Pilcrow

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="h-8 w-8 p-0" size="sm" title="文本样式" variant="ghost">
          <ActiveIcon className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onClick={() => editor.chain().focus().setParagraph().run()}>
          <Pilcrow className="mr-2 h-4 w-4" /> 正文
        </DropdownMenuItem>
        {HEADINGS.map(({ level, icon: Icon, label }) => (
          <DropdownMenuItem
            key={level}
            onClick={() => editor.chain().focus().toggleHeading({ level }).run()}
          >
            <Icon className="mr-2 h-4 w-4" /> {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function HighlightMenu({ editor }: EditorToolbarProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Toggle
          className="h-8 w-8 p-0"
          pressed={editor.isActive("highlight")}
          size="sm"
          title="高亮"
        >
          <Highlighter className="h-4 w-4" />
        </Toggle>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {HIGHLIGHT_COLORS.map((color) => (
          <DropdownMenuItem
            key={color.value}
            onClick={() => editor.chain().focus().toggleHighlight({ color: color.value }).run()}
          >
            <span
              className="mr-2 inline-block h-4 w-4 rounded-sm border"
              style={{ backgroundColor: color.value }}
            />
            {color.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={() => editor.chain().focus().unsetHighlight().run()}>
          <span className="mr-2 inline-block h-4 w-4 rounded-sm border bg-background" />
          无高亮
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function LinkControl({ editor }: EditorToolbarProps) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState("")

  const isActive = editor.isActive("link")

  const handleToggle = () => {
    if (isActive) {
      editor.chain().focus().unsetLink().run()
      return
    }
    setUrl(editor.getAttributes("link").href ?? "")
    setOpen(true)
  }

  const applyLink = () => {
    const trimmed = url.trim()
    if (trimmed) {
      editor.chain().focus().extendMarkRange("link").setLink({ href: trimmed }).run()
    }
    setOpen(false)
    setUrl("")
  }

  return (
    <>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={handleToggle}
        pressed={isActive}
        size="sm"
        title={isActive ? "移除链接" : "添加链接"}
      >
        <LinkIcon className="h-4 w-4" />
      </Toggle>

      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>添加链接</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="link-url">URL</Label>
            <Input
              id="link-url"
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  applyLink()
                }
              }}
              placeholder="https://example.com"
              value={url}
            />
          </div>
          <DialogFooter>
            <Button onClick={() => setOpen(false)} type="button" variant="ghost">
              取消
            </Button>
            <Button disabled={!url.trim()} onClick={applyLink} type="button">
              添加链接
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

const LINE_BREAK = /\r\n?|\n/

function ChapterVoiceInput({ chapterId, editor, projectId, voiceDisabled }: EditorToolbarProps) {
  const scopeKey = JSON.stringify(["chapter", projectId, chapterId])
  const anchor = useRef<{ scopeKey: string; selection: Selection } | null>(null)

  function insert(text: string): true | string {
    const saved = anchor.current
    if (
      !saved ||
      saved.scopeKey !== scopeKey ||
      voiceDisabled ||
      editor.isDestroyed ||
      !editor.isEditable ||
      !editor.view.dom.isConnected ||
      saved.selection.$from.doc !== editor.state.doc
    ) {
      return "章节或原文已改变。请复制听写稿，回到目标位置粘贴。"
    }
    if (!text.trim()) {
      return "请先填写要插入的文字。"
    }
    const { doc, schema } = editor.state
    const { selection } = saved
    // Never replace a whole chapter, even if the editor still has Ctrl+A selected.
    const end = Selection.atEnd(doc)
    const all =
      !selection.empty && selection.from <= Selection.atStart(doc).from && selection.to >= end.to
    const target = all ? end : selection
    if (!(target.$from.parent.inlineContent && target.$to.parent.inlineContent)) {
      return "请复制听写稿，放到正文的文字段落里。"
    }
    const tr = closeHistory(editor.state.tr)
    if (!tr.selection.eq(target)) {
      tr.setSelection(target)
    }
    const lines = text.split(LINE_BREAK)
    if (lines.length === 1 || tr.selection.$from.parent.type.spec.code) {
      tr.insertText(lines.join("\n"))
    } else {
      // Open paragraph edges join the first and last line to the existing sentence.
      const marks = tr.storedMarks ?? target.$from.marks()
      const paragraphs = lines.map((line) =>
        schema.nodes.paragraph.create(null, line ? schema.text(line, marks) : null)
      )
      tr.replaceSelection(new Slice(Fragment.from(paragraphs), 1, 1))
    }
    if (!tr.docChanged) {
      return "此处无法插入文字。请复制听写稿，选好正文位置后粘贴。"
    }
    anchor.current = null
    editor.view.dispatch(tr.scrollIntoView())
    editor.view.dispatch(closeHistory(editor.state.tr))
    editor.commands.focus()
    return true
  }

  return (
    <VoiceInput
      disabled={voiceDisabled || !editor.isEditable}
      getTarget={() => (editor.isDestroyed ? null : editor.view.dom)}
      onInsert={insert}
      onStart={() => {
        anchor.current = { scopeKey, selection: editor.state.selection }
      }}
      projectId={projectId}
      scopeKey={scopeKey}
    />
  )
}

export function EditorToolbar(props: EditorToolbarProps) {
  const { editor } = props
  return (
    <div
      className="flex shrink-0 flex-wrap items-center justify-center gap-y-1 border-b bg-background px-1 py-1.5 [&>button]:size-7 [&>button]:min-w-0 [&>button]:shrink-0"
      data-testid="editor-toolbar"
    >
      <ChapterVoiceInput {...props} />
      <ToolbarSeparator />
      <Button
        className="h-8 w-8 p-0"
        disabled={!editor.can().undo()}
        onClick={() => editor.chain().focus().undo().run()}
        size="sm"
        title="撤销"
        type="button"
        variant="ghost"
      >
        <Undo2 className="h-4 w-4" />
      </Button>
      <Button
        className="h-8 w-8 p-0"
        disabled={!editor.can().redo()}
        onClick={() => editor.chain().focus().redo().run()}
        size="sm"
        title="重做"
        type="button"
        variant="ghost"
      >
        <Redo2 className="h-4 w-4" />
      </Button>

      <ToolbarSeparator />

      <HeadingMenu editor={editor} />

      <ToolbarSeparator />

      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleBold().run()}
        pressed={editor.isActive("bold")}
        size="sm"
        title="加粗"
      >
        <Bold className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleItalic().run()}
        pressed={editor.isActive("italic")}
        size="sm"
        title="斜体"
      >
        <Italic className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleUnderline().run()}
        pressed={editor.isActive("underline")}
        size="sm"
        title="下划线"
      >
        <Underline className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleStrike().run()}
        pressed={editor.isActive("strike")}
        size="sm"
        title="删除线"
      >
        <Strikethrough className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleCode().run()}
        pressed={editor.isActive("code")}
        size="sm"
        title="行内代码"
      >
        <Code className="h-4 w-4" />
      </Toggle>
      <HighlightMenu editor={editor} />

      <ToolbarSeparator />

      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().setTextAlign("left").run()}
        pressed={editor.isActive({ textAlign: "left" })}
        size="sm"
        title="左对齐"
      >
        <AlignLeft className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().setTextAlign("center").run()}
        pressed={editor.isActive({ textAlign: "center" })}
        size="sm"
        title="居中对齐"
      >
        <AlignCenter className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().setTextAlign("right").run()}
        pressed={editor.isActive({ textAlign: "right" })}
        size="sm"
        title="右对齐"
      >
        <AlignRight className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().setTextAlign("justify").run()}
        pressed={editor.isActive({ textAlign: "justify" })}
        size="sm"
        title="两端对齐"
      >
        <AlignJustify className="h-4 w-4" />
      </Toggle>

      <ToolbarSeparator />

      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleBulletList().run()}
        pressed={editor.isActive("bulletList")}
        size="sm"
        title="项目符号列表"
      >
        <List className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleOrderedList().run()}
        pressed={editor.isActive("orderedList")}
        size="sm"
        title="编号列表"
      >
        <ListOrdered className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleTaskList().run()}
        pressed={editor.isActive("taskList")}
        size="sm"
        title="任务列表"
      >
        <ListTodo className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleBlockquote().run()}
        pressed={editor.isActive("blockquote")}
        size="sm"
        title="引用"
      >
        <Quote className="h-4 w-4" />
      </Toggle>
      <Toggle
        className="h-8 w-8 p-0"
        onPressedChange={() => editor.chain().focus().toggleCodeBlock().run()}
        pressed={editor.isActive("codeBlock")}
        size="sm"
        title="代码块"
      >
        <SquareCode className="h-4 w-4" />
      </Toggle>

      <ToolbarSeparator />

      <LinkControl editor={editor} />
    </div>
  )
}
