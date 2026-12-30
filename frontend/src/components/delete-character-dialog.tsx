import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { api, type Character } from "@/lib/api"

interface DeleteCharacterDialogProps {
  character: Character
  onOpenChange: (open: boolean) => void
  open: boolean
  projectId: string
}

export function DeleteCharacterDialog({
  open,
  onOpenChange,
  projectId,
  character,
}: DeleteCharacterDialogProps) {
  const queryClient = useQueryClient()

  const deleteCharacterMutation = useMutation({
    mutationFn: () => api.characters.delete(projectId, character.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["characters", projectId] })
      toast.success(`角色“${character.name}”已删除！`)
      onOpenChange(false)
    },
    onError: (error) => {
      toast.error(`角色删除失败：${error.message}`)
    },
  })

  const handleDelete = () => {
    deleteCharacterMutation.mutate()
  }

  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除角色</AlertDialogTitle>
          <AlertDialogDescription>
            确定要删除角色 <strong>{character.name}</strong> 吗？此操作无法撤销。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleteCharacterMutation.isPending}>取消</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={deleteCharacterMutation.isPending}
            onClick={handleDelete}
          >
            {deleteCharacterMutation.isPending ? "删除中…" : "删除角色"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
