import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { api, type Character } from "@/lib/api"

const characterSchema = z.object({
  name: z.string().min(1, "请输入角色名称").max(100, "角色名称过长"),
  description: z.string().optional(),
  // role field removed - users can describe character roles freely in description
  // appearance, personality, backstory, motivation removed - simplified to just name and description
})

type CharacterFormData = z.infer<typeof characterSchema>

interface CharacterDialogProps {
  character?: Character | null
  mode: "create" | "edit"
  onOpenChange: (open: boolean) => void
  open: boolean
  projectId: string
}

export function CharacterDialog({
  open,
  onOpenChange,
  projectId,
  character,
  mode,
}: CharacterDialogProps) {
  const queryClient = useQueryClient()

  const form = useForm<CharacterFormData>({
    resolver: zodResolver(characterSchema),
    defaultValues: {
      name: character?.name || "",
      description: character?.description || "",
      // role field removed
      // appearance, personality, backstory, motivation removed - simplified to just name and description
    },
  })

  // Reset form when character or mode changes
  useEffect(() => {
    form.reset({
      name: character?.name || "",
      description: character?.description || "",
      // role field removed
      // appearance, personality, backstory, motivation removed - simplified to just name and description
    })
  }, [character, form])

  const createCharacterMutation = useMutation({
    mutationFn: (data: CharacterFormData) => api.characters.create(projectId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["characters", projectId] })
      toast.success("角色创建成功！")
      onOpenChange(false)
      form.reset()
    },
    onError: (error) => {
      toast.error(`角色创建失败：${error.message}`)
    },
  })

  const updateCharacterMutation = useMutation({
    mutationFn: (data: CharacterFormData) => {
      if (!character?.id) {
        throw new Error("更新角色时缺少角色 ID")
      }
      return api.characters.update(projectId, character.id, data)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["characters", projectId] })
      toast.success("角色更新成功！")
      onOpenChange(false)
    },
    onError: (error) => {
      toast.error(`角色更新失败：${error.message}`)
    },
  })

  const onSubmit = (data: CharacterFormData) => {
    if (mode === "create") {
      createCharacterMutation.mutate(data)
    } else {
      updateCharacterMutation.mutate(data)
    }
  }

  const isLoading = createCharacterMutation.isPending || updateCharacterMutation.isPending

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === "create" ? "创建新角色" : `编辑 ${character?.name}`}</DialogTitle>
          <DialogDescription>
            {mode === "create" ? "为作品的设定集添加一个新角色。" : "更新角色资料。"}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form className="space-y-6" onSubmit={form.handleSubmit(onSubmit)}>
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>名称 *</FormLabel>
                  <FormControl>
                    <Input {...field} name="character_name" placeholder="角色名称" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>角色简介</FormLabel>
                  <FormControl>
                    <Textarea
                      className="min-h-[80px]"
                      placeholder="简要描述角色，包括其身份、性格和在故事中的作用"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Appearance, personality, backstory, motivation fields removed - simplified to just name and description */}

            <DialogFooter>
              <Button
                disabled={isLoading}
                onClick={() => onOpenChange(false)}
                type="button"
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={isLoading} type="submit">
                {(() => {
                  if (isLoading) {
                    return "保存中…"
                  }
                  return mode === "create" ? "创建角色" : "保存更改"
                })()}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
