import { createFileRoute, Link } from "@tanstack/react-router"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export const Route = createFileRoute("/privacy")({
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
      <h1 className="mb-6 font-bold text-3xl">隐私说明</h1>
      <div className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle>本机存储</CardTitle>
          </CardHeader>
          <CardContent className="leading-relaxed">
            书稿、历史版本、资料、对话和设置保存在本机。服务密钥加密保存在本机数据库中，解密文件也在本机。请勿把数据目录提交到代码仓库或分享给他人。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>AI 与联网</CardTitle>
          </CardHeader>
          <CardContent className="leading-relaxed">
            使用云端模型时，输入和任务所需的上下文会发送给所选服务商，可能包括正文、资料和对话。使用联网检索、下载模型或连接远端服务时，会访问相应的外部地址。请先确认服务设置和数据处理规则。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>语音输入</CardTitle>
          </CardHeader>
          <CardContent className="leading-relaxed">
            录音需要麦克风权限。语音识别使用本机配置的引擎和模型。识别结果在提交给云端助手后，按该服务的规则处理。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>备份与删除</CardTitle>
          </CardHeader>
          <CardContent className="leading-relaxed">
            使用远程备份时，备份文件会发送到你配置的服务器。彻底删除书库中的作品不会删除已导出的文件、可读镜像或其他备份。
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
