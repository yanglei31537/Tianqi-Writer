import { useEffect, useState } from "react"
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
import { Textarea } from "@/components/ui/textarea"

export interface CodexEntryValues {
  /** Only present for entry types that can be auto-linked from the manuscript. */
  aliases?: string[]
  description: string
  name: string
}

interface CodexEntryDialogProps {
  initialAliases?: string[]
  initialDescription?: string
  initialName?: string
  isSaving: boolean
  mode: "create" | "edit"
  nameLabel: string
  nounLabel: string
  onOpenChange: (open: boolean) => void
  onSubmit: (values: CodexEntryValues) => void
  open: boolean
  /** Shows the alias field; names and aliases are both recognised in the manuscript. */
  showAliases?: boolean
}

/**
 * Shared create/edit dialog for the codex entities (characters, locations,
 * lore, plot threads). They all reduce to a name/title plus a description, so a
 * single controlled form drives every type — the parent owns the mutation and
 * maps the values onto the right API client.
 */
const ALIAS_SEPARATOR_PATTERN = /[、，,;；\n]+/

/** Splits the alias field, dropping blanks, duplicates and the entry's own name. */
export function parseAliases(input: string, name: string): string[] {
  const seen = new Set<string>([name])
  const aliases: string[] = []
  for (const part of input.split(ALIAS_SEPARATOR_PATTERN)) {
    const alias = part.trim()
    if (alias && !seen.has(alias)) {
      seen.add(alias)
      aliases.push(alias)
    }
  }
  return aliases
}

export function CodexEntryDialog({
  open,
  onOpenChange,
  mode,
  nounLabel,
  nameLabel,
  initialName = "",
  initialDescription = "",
  initialAliases,
  showAliases = false,
  isSaving,
  onSubmit,
}: CodexEntryDialogProps) {
  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState(initialDescription)
  const seededAliases = (initialAliases ?? []).join("、")
  const [aliases, setAliases] = useState(seededAliases)

  // Reseed the fields whenever the dialog opens for a different entry.
  useEffect(() => {
    if (open) {
      setName(initialName)
      setDescription(initialDescription)
      setAliases(seededAliases)
    }
  }, [open, initialName, initialDescription, seededAliases])

  const trimmedName = name.trim()
  const canSave = trimmedName.length > 0 && !isSaving

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSave) {
      return
    }
    onSubmit({
      name: trimmedName,
      description: description.trim(),
      ...(showAliases ? { aliases: parseAliases(aliases, trimmedName) } : {}),
    })
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === "create" ? `添加${nounLabel}` : `编辑${nounLabel}`}</DialogTitle>
          <DialogDescription>
            {mode === "create" ? `向作品设定集中添加${nounLabel}。` : `更新这条${nounLabel}。`}
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-6" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <Label htmlFor="codex-entry-name">{nameLabel} *</Label>
            <Input
              autoFocus
              id="codex-entry-name"
              onChange={(event) => setName(event.target.value)}
              placeholder={`${nameLabel}`}
              value={name}
            />
          </div>

          {showAliases && (
            <div className="space-y-2">
              <Label htmlFor="codex-entry-aliases">别名</Label>
              <Input
                id="codex-entry-aliases"
                onChange={(event) => setAliases(event.target.value)}
                placeholder="用顿号或逗号隔开，例如：老罗、罗站长"
                value={aliases}
              />
              <p className="text-muted-foreground text-xs">
                正文里出现名称或别名时，写作页的“参考”里会自动列出这一条。
              </p>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="codex-entry-description">描述</Label>
            <Textarea
              className="min-h-[120px]"
              id="codex-entry-description"
              onChange={(event) => setDescription(event.target.value)}
              placeholder={`描述这条${nounLabel}…`}
              value={description}
            />
          </div>

          <DialogFooter>
            <Button
              disabled={isSaving}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button disabled={!canSave} type="submit">
              {(() => {
                if (isSaving) {
                  return "保存中…"
                }
                return mode === "create" ? `添加${nounLabel}` : "保存更改"
              })()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
