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
import { api, type Location } from "@/lib/api"

interface DeleteLocationDialogProps {
  location: Location
  onOpenChange: (open: boolean) => void
  open: boolean
  projectId: string
}

export function DeleteLocationDialog({
  open,
  onOpenChange,
  location,
  projectId,
}: DeleteLocationDialogProps) {
  const queryClient = useQueryClient()

  const deleteLocationMutation = useMutation({
    mutationFn: () => api.locations.delete(projectId, location.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["locations", projectId] })
      toast.success(`地点“${location.name}”已删除！`)
      onOpenChange(false)
    },
    onError: (error) => {
      toast.error(`地点删除失败：${error.message}`)
    },
  })

  const handleDelete = () => {
    deleteLocationMutation.mutate()
  }

  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除地点</AlertDialogTitle>
          <AlertDialogDescription>
            确定要删除地点“{location.name}”吗？此操作无法撤销，并会将该地点从作品设定集中永久移除。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleteLocationMutation.isPending}>取消</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={deleteLocationMutation.isPending}
            onClick={handleDelete}
          >
            {deleteLocationMutation.isPending ? "删除中…" : "删除地点"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
