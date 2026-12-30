import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useMemo } from "react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { api, type Character, type Location, type LoreEntry, type PlotThread } from "@/lib/api"

// Define field types for dynamic form generation
type FieldType = "text" | "textarea" | "select" | "number"

interface CodexFormField {
  label: string
  name: string
  options?: { value: string; label: string }[]
  placeholder?: string
  required?: boolean
  type: FieldType
  validation?: z.ZodSchema<unknown>
}

// Character form configuration based on database schema
const characterFormConfig: CodexFormField[] = [
  {
    name: "name",
    label: "姓名",
    type: "text",
    required: true,
    placeholder: "角色姓名",
    validation: z.string().min(1, "请输入姓名").max(100, "姓名过长"),
  },
  {
    name: "role",
    label: "角色定位",
    type: "select",
    placeholder: "选择角色定位",
    options: [
      { value: "protagonist", label: "主角" },
      { value: "antagonist", label: "反派" },
      { value: "supporting", label: "配角" },
      { value: "minor", label: "次要角色" },
    ],
    validation: z
      .union([z.enum(["protagonist", "antagonist", "supporting", "minor"]), z.literal("")])
      .optional(),
  },
  {
    name: "description",
    label: "简介",
    type: "textarea",
    placeholder: "简要描述这个角色",
    validation: z.string().optional(),
  },
  {
    name: "appearance",
    label: "外貌",
    type: "textarea",
    placeholder: "外形、服装和辨识特征",
    validation: z.string().optional(),
  },
  {
    name: "personality",
    label: "性格",
    type: "textarea",
    placeholder: "性格特征、习惯与举止",
    validation: z.string().optional(),
  },
  {
    name: "backstory",
    label: "背景故事",
    type: "textarea",
    placeholder: "角色经历、成长环境与过往事件",
    validation: z.string().optional(),
  },
  {
    name: "motivation",
    label: "动机",
    type: "textarea",
    placeholder: "角色的目标、恐惧与渴望",
    validation: z.string().optional(),
  },
]

// Location form configuration based on database schema
const locationFormConfig: CodexFormField[] = [
  {
    name: "name",
    label: "名称",
    type: "text",
    required: true,
    placeholder: "地点名称",
    validation: z.string().min(1, "请输入名称").max(100, "名称过长"),
  },
  {
    name: "type",
    label: "类型",
    type: "select",
    placeholder: "选择类型",
    options: [
      { value: "city", label: "城市" },
      { value: "country", label: "国家" },
      { value: "building", label: "建筑" },
      { value: "room", label: "房间" },
      { value: "fantasy_realm", label: "幻想世界" },
      { value: "planet", label: "星球" },
      { value: "dimension", label: "异次元" },
    ],
    validation: z
      .enum(["city", "country", "building", "room", "fantasy_realm", "planet", "dimension"])
      .optional(),
  },
  {
    name: "description",
    label: "描述",
    type: "textarea",
    placeholder: "详细描述这个地点",
    validation: z.string().optional(),
  },
]

// Lore form configuration - using generic fields for now
const loreFormConfig: CodexFormField[] = [
  {
    name: "name",
    label: "标题",
    type: "text",
    required: true,
    placeholder: "设定条目标题",
    validation: z.string().min(1, "请输入标题").max(100, "标题过长"),
  },
  {
    name: "type",
    label: "类型",
    type: "select",
    placeholder: "选择类型",
    options: [
      { value: "core_rule", label: "核心规则" },
      { value: "history", label: "历史" },
      { value: "culture", label: "文化" },
      { value: "magic_system", label: "魔法体系" },
      { value: "technology", label: "科技" },
      { value: "religion", label: "宗教" },
      { value: "politics", label: "政治" },
      { value: "custom", label: "自定义" },
    ],
    validation: z.string().optional(),
  },
  {
    name: "description",
    label: "描述",
    type: "textarea",
    placeholder: "详细描述这条世界观设定",
    validation: z.string().optional(),
  },
]

// Plot form configuration - for story structure and narrative threads
const plotFormConfig: CodexFormField[] = [
  {
    name: "title",
    label: "标题",
    type: "text",
    required: true,
    placeholder: "情节线标题",
    validation: z.string().min(1, "请输入标题").max(100, "标题过长"),
  },
  {
    name: "type",
    label: "类型",
    type: "select",
    placeholder: "选择类型",
    options: [
      { value: "inciting_incident", label: "诱发事件" },
      { value: "plot_point_1", label: "第一情节点" },
      { value: "midpoint", label: "中点" },
      { value: "plot_point_2", label: "第二情节点" },
      { value: "climax", label: "高潮" },
      { value: "resolution", label: "结局" },
      { value: "custom", label: "自定义" },
    ],
    validation: z.string().optional(),
  },
  {
    name: "order",
    label: "顺序",
    type: "number",
    placeholder: "故事中的顺序（1、2、3…）",
    validation: z.number().int().positive("顺序必须是正整数"),
  },
  {
    name: "status",
    label: "状态",
    type: "select",
    placeholder: "选择状态",
    options: [
      { value: "planned", label: "已计划" },
      { value: "in_progress", label: "进行中" },
      { value: "completed", label: "已完成" },
    ],
    validation: z.string().optional(),
  },
  {
    name: "description",
    label: "描述",
    type: "textarea",
    placeholder: "详细描述这条情节线",
    validation: z.string().optional(),
  },
]

// Create dynamic schema from form config
const createDynamicSchema = (fields: CodexFormField[]) => {
  const schemaFields: Record<string, z.ZodSchema<unknown>> = {}

  for (const field of fields) {
    if (field.validation) {
      schemaFields[field.name] = field.validation
    } else {
      schemaFields[field.name] = z.string().optional()
    }
  }

  return z.object(schemaFields)
}

// Get form configuration based on entry type
const getFormConfig = (entryType: "characters" | "locations" | "lore" | "plot") => {
  switch (entryType) {
    case "characters":
      return characterFormConfig
    case "locations":
      return locationFormConfig
    case "lore":
      return loreFormConfig
    case "plot":
      return plotFormConfig
    default:
      throw new Error(`尚未实现 ${entryType} 的表单配置`)
  }
}

interface DynamicCodexFormProps {
  entry: Character | Location | LoreEntry | PlotThread
  entryType: "characters" | "locations" | "lore" | "plot"
  onCancel: () => void
  onSave: () => void
  projectId: string
}

// Create default values from entry data
const createDefaultValues = (
  entryData: Character | Location | LoreEntry | PlotThread,
  fields: CodexFormField[]
) => {
  const defaults: Record<string, unknown> = {}
  for (const field of fields) {
    const value = (entryData as unknown as Record<string, unknown>)[field.name]
    // For select fields, preserve null/undefined as empty string to allow clearing
    defaults[field.name] = value ?? ""
  }
  return defaults
}

export function DynamicCodexForm({
  entry,
  projectId,
  entryType,
  onSave,
  onCancel,
}: DynamicCodexFormProps) {
  const queryClient = useQueryClient()

  const formConfig = useMemo(() => getFormConfig(entryType), [entryType])
  const schema = useMemo(() => createDynamicSchema(formConfig), [formConfig])
  const defaultValues = useMemo(() => createDefaultValues(entry, formConfig), [entry, formConfig])

  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues,
  })

  const updateMutation = useMutation({
    mutationFn: (data: Record<string, unknown>): Promise<unknown> => {
      if (entryType === "characters") {
        return api.characters.update(projectId, entry.id, data)
      }
      if (entryType === "locations") {
        return api.locations.update(projectId, entry.id, data)
      }
      if (entryType === "lore") {
        return api.lore.update(projectId, entry.id, data)
      }
      if (entryType === "plot") {
        return api.plot.update(projectId, entry.id, data)
      }
      throw new Error(`尚未实现 ${entryType} 的更新操作`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [entryType, projectId] })
      toast.success("条目已更新")
      onSave()
    },
    onError: (error) => {
      toast.error(`更新失败：${error.message}`)
    },
  })

  const onSubmit = (data: Record<string, unknown>) => {
    updateMutation.mutate(data)
  }

  const renderField = (field: CodexFormField) => {
    switch (field.type) {
      case "text":
        return (
          <FormField
            control={form.control}
            key={field.name}
            name={field.name}
            render={({ field: formField }) => (
              <FormItem>
                <FormLabel>
                  {field.label} {field.required && "*"}
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder={field.placeholder}
                    {...formField}
                    value={formField.value as string}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )

      case "textarea":
        return (
          <FormField
            control={form.control}
            key={field.name}
            name={field.name}
            render={({ field: formField }) => (
              <FormItem>
                <FormLabel>
                  {field.label} {field.required && "*"}
                </FormLabel>
                <FormControl>
                  <Textarea
                    className="min-h-[80px]"
                    placeholder={field.placeholder}
                    {...formField}
                    value={formField.value as string}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )

      case "select":
        return (
          <FormField
            control={form.control}
            key={field.name}
            name={field.name}
            render={({ field: formField }) => (
              <FormItem>
                <FormLabel>
                  {field.label} {field.required && "*"}
                </FormLabel>
                <Select
                  onValueChange={(value) => {
                    // Allow clearing the value by passing empty string
                    formField.onChange(value === "clear" ? "" : value)
                  }}
                  value={(formField.value as string) || ""}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder={field.placeholder} />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {/* Add clear option if field is not required */}
                    {!field.required && (
                      <SelectItem value="clear">
                        <span className="text-muted-foreground italic">清除选择</span>
                      </SelectItem>
                    )}
                    {field.options?.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
        )

      case "number":
        return (
          <FormField
            control={form.control}
            key={field.name}
            name={field.name}
            render={({ field: formField }) => (
              <FormItem>
                <FormLabel>
                  {field.label} {field.required && "*"}
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder={field.placeholder}
                    type="number"
                    {...formField}
                    onChange={(e) => {
                      const value = e.target.value
                      // Allow clearing the input, otherwise parse as a number.
                      formField.onChange(value === "" ? null : Number.parseInt(value, 10))
                    }}
                    value={formField.value as string}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )

      default:
        return null
    }
  }

  return (
    <Form {...form}>
      <form className="space-y-6" onSubmit={form.handleSubmit(onSubmit)}>
        <div className="space-y-4">{formConfig.map((field) => renderField(field))}</div>

        <div className="flex justify-end gap-2">
          <Button
            disabled={updateMutation.isPending}
            onClick={onCancel}
            type="button"
            variant="outline"
          >
            取消
          </Button>
          <Button disabled={updateMutation.isPending} type="submit">
            {updateMutation.isPending ? "保存中…" : "保存修改"}
          </Button>
        </div>
      </form>
    </Form>
  )
}
