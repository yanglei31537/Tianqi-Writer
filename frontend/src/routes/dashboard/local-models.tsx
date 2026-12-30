import { createFileRoute } from "@tanstack/react-router"
import { LocalModelCenter } from "@/components/local-model-center"
import { PreferencesPage } from "@/components/preferences-page"

function LocalModelsPage() {
  return (
    <PreferencesPage
      description="用这台电脑运行写作模型。可以使用内置的 llama.cpp，也可以连接 Ollama。"
      title="本地模型"
    >
      <LocalModelCenter />
    </PreferencesPage>
  )
}

export const Route = createFileRoute("/dashboard/local-models")({
  component: LocalModelsPage,
})
