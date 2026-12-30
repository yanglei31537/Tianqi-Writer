import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { getActiveEditor } from "@/lib/active-editor"
import {
  type CheckIssue,
  type CheckKind,
  type CheckResult,
  writingCheckApi,
} from "@/lib/api/writing-check"
import { buildTextIndex, locateQuote } from "@/lib/editor-text"

interface CheckPanelProps {
  chapterId: string | null
  projectId: string
  /** The check reads the saved chapter, so it waits until the latest typing is saved. */
  unsaved: boolean
}

const KIND_NAMES: Record<CheckKind, string> = { typo: "错别字", sensitive: "敏感词" }
const LINE_BREAK_PATTERN = /\n+/

function findInEditor(issue: CheckIssue) {
  const editor = getActiveEditor()
  if (!editor) {
    return null
  }
  const range = locateQuote(buildTextIndex(editor.state.doc), issue)
  return range ? { editor, range } : null
}

function SensitiveWords() {
  const queryClient = useQueryClient()
  const { data: lexicon } = useQuery({
    queryKey: ["sensitive-lexicon"],
    queryFn: async () => await writingCheckApi.getLexicon(),
  })
  const [draft, setDraft] = useState<string | null>(null)
  const [builtin, setBuiltin] = useState<boolean | null>(null)
  const words = draft ?? (lexicon?.words ?? []).join("\n")
  const builtinEnabled = builtin ?? lexicon?.builtinEnabled ?? true

  const save = useMutation({
    mutationFn: async () =>
      await writingCheckApi.saveLexicon({
        builtinEnabled,
        words: [...new Set(words.split(LINE_BREAK_PATTERN).map((word) => word.trim()))].filter(
          Boolean
        ),
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(["sensitive-lexicon"], saved)
      setDraft(null)
      setBuiltin(null)
      toast.success("词库已保存")
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "词库没有保存成功"),
  })

  return (
    <details className="rounded-2xl bg-muted px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">我的敏感词</summary>
      <div className="mt-3 flex flex-col gap-3">
        <label className="flex items-center gap-2 text-sm" htmlFor="builtin-lexicon">
          <Checkbox
            checked={builtinEnabled}
            id="builtin-lexicon"
            onCheckedChange={(checked) => setBuiltin(checked === true)}
          />
          同时使用内置的基础词库
        </label>
        <Textarea
          aria-label="自己加的敏感词，一行一个"
          className="min-h-24 bg-background text-sm"
          onChange={(event) => setDraft(event.target.value)}
          placeholder="自己加的词，一行一个"
          value={words}
        />
        <Button
          className="self-start"
          disabled={save.isPending || !lexicon}
          onClick={() => save.mutate()}
          size="sm"
          type="button"
        >
          {save.isPending ? "正在保存…" : "保存词库"}
        </Button>
      </div>
    </details>
  )
}

export function CheckPanel({ chapterId, projectId, unsaved }: CheckPanelProps) {
  const [kinds, setKinds] = useState<Record<CheckKind, boolean>>({ typo: true, sensitive: true })
  const [result, setResult] = useState<CheckResult | null>(null)

  const check = useMutation({
    mutationFn: async () =>
      await writingCheckApi.check(
        projectId,
        chapterId as string,
        (Object.keys(kinds) as CheckKind[]).filter((kind) => kinds[kind])
      ),
    onSuccess: setResult,
    onError: (error) => toast.error(error instanceof Error ? error.message : "检查没有完成"),
  })

  if (!chapterId) {
    return <p className="p-6 text-muted-foreground text-sm">检查是按章做的。先在左边选一章。</p>
  }

  const dismiss = (issue: CheckIssue) =>
    setResult(
      (current) =>
        current && { ...current, issues: current.issues.filter((item) => item.id !== issue.id) }
    )

  const locate = (issue: CheckIssue) => {
    const found = findInEditor(issue)
    if (!found) {
      toast.info("这处文字已经改过了。")
      dismiss(issue)
      return
    }
    found.editor.chain().focus().setTextSelection(found.range).scrollIntoView().run()
  }

  const fix = (issue: CheckIssue) => {
    const found = findInEditor(issue)
    if (!(found && issue.suggestion)) {
      toast.info("这处文字已经改过了。")
      dismiss(issue)
      return
    }
    found.editor
      .chain()
      .focus()
      .insertContentAt(found.range, { type: "text", text: issue.suggestion })
      .run()
    dismiss(issue)
  }

  const nothingChosen = !(kinds.typo || kinds.sensitive)
  const issues = result?.issues ?? []

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <header>
        <h2 className="font-semibold text-base">检查这一章</h2>
        <p className="text-muted-foreground text-xs leading-5">
          错别字由 AI 来查，只报把握大的。敏感词只在你的电脑上比对，不联网，结果只供参考。
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-4">
        {(Object.keys(KIND_NAMES) as CheckKind[]).map((kind) => (
          <label className="flex items-center gap-2 text-sm" htmlFor={`check-${kind}`} key={kind}>
            <Checkbox
              checked={kinds[kind]}
              id={`check-${kind}`}
              onCheckedChange={(checked) => setKinds({ ...kinds, [kind]: checked === true })}
            />
            {KIND_NAMES[kind]}
          </label>
        ))}
        <Button
          disabled={check.isPending || unsaved || nothingChosen}
          onClick={() => check.mutate()}
          size="sm"
          type="button"
        >
          {check.isPending ? "正在检查…" : "开始检查"}
        </Button>
      </div>
      {unsaved && (
        <p className="text-muted-foreground text-xs">正在保存你刚写的内容，保存完就能查。</p>
      )}

      {result?.notice && (
        <p className="rounded-2xl bg-muted p-3 text-sm" role="status">
          {result.notice.code === "no_provider"
            ? "还没有连接 AI 服务，所以错别字没有查，下面只有敏感词的结果。"
            : result.notice.message}{" "}
          {result.notice.code === "no_provider" && (
            <Link className="text-primary underline underline-offset-4" to="/dashboard/ai">
              去连接 AI 服务
            </Link>
          )}
        </p>
      )}

      {result && issues.length === 0 && (
        <p className="rounded-2xl bg-muted p-4 text-sm">没有发现问题。</p>
      )}

      {issues.length > 0 && (
        <ul className="flex flex-col rounded-2xl bg-muted px-4">
          {issues.map((issue, index) => (
            <li
              className={`flex flex-col gap-1.5 py-3 ${index > 0 ? "border-t" : ""}`}
              key={issue.id}
            >
              <p className="text-sm">
                <span className="mr-2 text-muted-foreground text-xs">{KIND_NAMES[issue.kind]}</span>
                <span className="font-medium text-destructive">{issue.quote}</span>
                {issue.suggestion && <span> → {issue.suggestion}</span>}
              </p>
              <p className="text-muted-foreground text-xs leading-5">{issue.reason}</p>
              <div className="flex flex-wrap gap-1">
                <Button
                  className="h-7 px-3 text-xs"
                  onClick={() => locate(issue)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  找到这里
                </Button>
                {issue.suggestion && (
                  <Button
                    className="h-7 px-3 text-xs"
                    onClick={() => fix(issue)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    改成“{issue.suggestion}”
                  </Button>
                )}
                <Button
                  className="h-7 px-3 text-xs"
                  onClick={() => dismiss(issue)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  不用改
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <SensitiveWords />
    </div>
  )
}
