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
import { api, type Location } from "@/lib/api"

const locationSchema = z.object({
  name: z.string().min(1, "请输入地点名称").max(100, "地点名称过长"),
  description: z.string().optional(),
  // type field removed - users can describe location types freely in description
  parentLocationId: z.string().optional(),
  image: z.string().optional(),
})

type LocationFormData = z.infer<typeof locationSchema>

interface LocationDialogProps {
  location?: Location | null
  mode: "create" | "edit"
  onOpenChange: (open: boolean) => void
  open: boolean
  projectId: string
}

export function LocationDialog({
  open,
  onOpenChange,
  projectId,
  location,
  mode,
}: LocationDialogProps) {
  const queryClient = useQueryClient()

  const form = useForm<LocationFormData>({
    resolver: zodResolver(locationSchema),
    defaultValues: {
      name: location?.name || "",
      description: location?.description || "",
      // type field removed
      parentLocationId: location?.parentLocationId || "",
      image: location?.image || "",
    },
  })

  // Reset form when location or mode changes
  useEffect(() => {
    form.reset({
      name: location?.name || "",
      description: location?.description || "",
      // type field removed
      parentLocationId: location?.parentLocationId || "",
      image: location?.image || "",
    })
  }, [location, form])

  const createLocationMutation = useMutation({
    mutationFn: (data: LocationFormData) => api.locations.create(projectId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["locations", projectId] })
      toast.success("地点创建成功！")
      onOpenChange(false)
      form.reset()
    },
    onError: (error) => {
      toast.error(`地点创建失败：${error.message}`)
    },
  })

  const updateLocationMutation = useMutation({
    mutationFn: (data: LocationFormData) => {
      if (!location?.id) {
        throw new Error("更新地点时缺少地点 ID")
      }
      return api.locations.update(projectId, location.id, data)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["locations", projectId] })
      toast.success("地点更新成功！")
      onOpenChange(false)
    },
    onError: (error) => {
      toast.error(`地点更新失败：${error.message}`)
    },
  })

  const onSubmit = (data: LocationFormData) => {
    if (mode === "create") {
      createLocationMutation.mutate(data)
    } else {
      updateLocationMutation.mutate(data)
    }
  }

  const isLoading = createLocationMutation.isPending || updateLocationMutation.isPending

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === "create" ? "创建新地点" : `编辑 ${location?.name}`}</DialogTitle>
          <DialogDescription>
            {mode === "create" ? "为作品的世界添加一个新地点。" : "更新地点资料。"}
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
                    <Input {...field} name="location_name" placeholder="地点名称" />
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
                  <FormLabel>地点描述</FormLabel>
                  <FormControl>
                    <Textarea
                      className="min-h-[100px]"
                      placeholder="描述这个地点的氛围、重要特征，以及它在故事中的作用…"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="parentLocationId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>上级地点</FormLabel>
                  <FormControl>
                    <Input placeholder="上级地点 ID（可选）" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="image"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>图片链接</FormLabel>
                  <FormControl>
                    <Input placeholder="https://example.com/image.jpg（可选）" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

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
                  return mode === "create" ? "创建地点" : "保存更改"
                })()}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
