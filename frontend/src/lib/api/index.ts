/**
 * Centralized API client exports
 *
 * This file exports all API clients in a structured way.
 * Import specific clients or the entire API object as needed.
 */

export type { AgentSkill, ProjectContextFile } from "./agent-tools"
export { agentToolsApi } from "./agent-tools"
export type {
  AiAgentMessageMetadata,
  AiAgentQuestion,
  AiAgentQuestionOption,
  AiAgentStep,
  AiChatMessage,
  AiChatRequest,
  AiChatResponse,
  AiChatSession,
} from "./ai"
// AI Chat API
export { aiApi } from "./ai"
export type {
  AiProvider,
  AiProviderDetails,
  CreateAiProviderData,
  OpenRouterExchangeData,
  UpdateAiProviderData,
} from "./ai-providers"
// AI Providers API
export { aiProvidersApi } from "./ai-providers"
export type { ApiClient, ApiRequestOptions } from "./base"
export { ApiError, apiCall } from "./base"
export type {
  Chapter,
  ChapterContent,
  SaveChapterContentResult,
} from "./chapters"
// Chapters API
export { chaptersApi } from "./chapters"
export type {
  Character,
  CreateCharacterData,
  UpdateCharacterData,
} from "./characters"
// Characters API
export { charactersApi, createCharacterApi } from "./characters"
export type { ProjectContent, SaveContentResult } from "./content"
// Writing content API
export { contentApi } from "./content"
export type {
  ChapterBreakdown,
  GeneratedName,
  NamingCategory,
  NamingResult,
  StyleDistillationResult,
} from "./creative-tools"
export { creativeToolsApi } from "./creative-tools"
export type {
  ApplyDistillationResult,
  ChapterDistillation,
  DistillationCategory,
  DistillationManifest,
  DistillationManifestChapter,
  DistilledEntity,
  NovelDistillationReport,
} from "./distillation"
// Novel distillation API
export { distillationApi } from "./distillation"
export type {
  ConnectionType,
  CreateGraphConnectionData,
  CreateGraphNodeData,
  CreateTextBlockData,
  GraphConnection,
  GraphNode,
  GraphNodeType,
  StoryElementType,
  TextBlock,
  UpdateGraphConnectionData,
  UpdateGraphNodeData,
  UpdateTextBlockData,
} from "./graph"
// Graph API
export { graphApi } from "./graph"
export type {
  CreateLocationData,
  Location,
  UpdateLocationData,
} from "./locations"
// Locations API
export { createLocationApi, locationsApi } from "./locations"
export type {
  CreateLoreData,
  LoreEntry,
  UpdateLoreData,
} from "./lore"
// Lore API
export { createLoreApi, loreApi } from "./lore"
export type { ProjectDocument, ProjectDocumentSummary } from "./novel-workspace"
export { novelWorkspaceApi } from "./novel-workspace"
export type {
  CreatePlotData,
  PlotThread,
  UpdatePlotData,
} from "./plot"
// Plot API
export { createPlotApi, plotApi } from "./plot"
export type {
  CreateNovelData,
  CreateProjectData,
  Novel,
  Project,
  UpdateNovelData,
  UpdateProjectData,
  Work,
} from "./projects"
// Project API (formerly Novel API)
export { novelApi, projectApi } from "./projects"
export type {
  ChapterAnalysisResult,
  StoryFact,
  StoryFactCategory,
  StoryFactStatus,
} from "./story-intelligence"
export { storyIntelligenceApi } from "./story-intelligence"
export type {
  CloudSyncScope,
  RestoreSummary,
  SaveWebDavConfig,
  WebDavAuthType,
  WebDavBackup,
  WebDavConfig,
} from "./webdav"
export { webdavApi } from "./webdav"
export type {
  WritingWorkflowEvent,
  WritingWorkflowRun,
  WritingWorkflowStage,
} from "./writing-workflow"
export { writingWorkflowApi } from "./writing-workflow"

import { agentToolsApi } from "./agent-tools"
import { aiApi } from "./ai"
import { aiProvidersApi } from "./ai-providers"
import { chaptersApi } from "./chapters"
import { charactersApi } from "./characters"
import { contentApi } from "./content"
import { creativeToolsApi } from "./creative-tools"
import { distillationApi } from "./distillation"
import { graphApi } from "./graph"
import { locationsApi } from "./locations"
import { loreApi } from "./lore"
import { novelWorkspaceApi } from "./novel-workspace"
import { plotApi } from "./plot"
import { novelApi, projectApi } from "./projects"
import { revisionsApi } from "./revisions"
import { storyIntelligenceApi } from "./story-intelligence"
import { webdavApi } from "./webdav"
import { writingWorkflowApi } from "./writing-workflow"

// Future API clients will be exported here:
// export { chapterApi } from "./chapters"
// export { organizationApi } from "./organizations"

/**
 * Combined API object for convenient access
 */
export const api = {
  projects: projectApi,
  novels: novelApi, // Legacy support
  ai: aiApi,
  aiProviders: aiProvidersApi,
  agentTools: agentToolsApi,
  novelWorkspace: novelWorkspaceApi,
  chapters: chaptersApi,
  content: contentApi,
  creativeTools: creativeToolsApi,
  distillation: distillationApi,
  characters: charactersApi,
  locations: locationsApi,
  lore: loreApi,
  plot: plotApi,
  revisions: revisionsApi,
  graph: graphApi,
  storyIntelligence: storyIntelligenceApi,
  writingWorkflow: writingWorkflowApi,
  webdav: webdavApi,
  // chapters: chapterApi,
  // organizations: organizationApi,
}
