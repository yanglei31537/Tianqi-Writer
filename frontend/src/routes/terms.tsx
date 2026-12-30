import { createFileRoute, Link } from "@tanstack/react-router"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export const Route = createFileRoute("/terms")({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <div className="container mx-auto max-w-4xl px-4 py-8">
      <Button asChild className="mb-4" variant="ghost">
        <Link className="flex items-center gap-2" to="/dashboard/projects">
          <ArrowLeft className="size-4" />
          返回书架
        </Link>
      </Button>
      <h1 className="mb-6 font-bold text-3xl">使用与许可</h1>
      <div className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle>作品与授权</CardTitle>
          </CardHeader>
          <CardContent className="leading-relaxed">
            请使用自己有权处理的内容。软件的源码许可不自动适用于你撰写的作品。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>第三方服务</CardTitle>
          </CardHeader>
          <CardContent className="leading-relaxed">
            模型、检索和远程存储服务可能另行收费。请核对所选服务的计费与使用条款。发布作品前，请核对生成的文字及其来源。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>软件许可</CardTitle>
          </CardHeader>
          <CardContent className="leading-relaxed">
            本程序采用《天启进入入口的许可
            1.0》。个人和单位内部可免费自用，禁止出售软件或通过相关服务变现。作者可通过自己的作品获得收入。完整许可见
            LICENSE，第三方来源和修改说明见
            NOTICE.md。软件按现状提供，具体保证和责任限制以许可原文为准。
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
