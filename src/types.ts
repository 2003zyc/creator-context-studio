export type AppView = 'workspace' | 'settings' | 'roadmap';

export type OutputTone = 'precise' | 'action';

export type ModelTarget = 'universal' | 'codex' | 'claude' | 'gemini';

export type LlmProviderKind = 'openai-compatible' | 'anthropic' | 'gemini';

export type TextSnippet = {
  id: string;
  path: string;
  language: string;
  content: string;
  truncated: boolean;
  charCount: number;
};

export type FolderSnapshot = {
  rootName: string;
  fileCount: number;
  includedFileCount: number;
  ignoredCount: number;
  capturedAt: string;
  tree: string;
  snippets: TextSnippet[];
  ignoredExamples: string[];
};

export type ClipboardImage = {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  width: number;
  height: number;
  size: number;
};

export type PromptSession = {
  id: string;
  title: string;
  goal: string;
  outputRequirement: string;
  manualText: string;
  additionalNotes: string;
  clipboardText: string;
  clipboardImages: ClipboardImage[];
  folderSnapshot: FolderSnapshot | null;
  modelTarget: ModelTarget;
  outputTone: OutputTone;
  createdAt: string;
  updatedAt: string;
};

export type WorkspaceState = {
  sessions: PromptSession[];
  activeSessionId: string | null;
};

export type ModelIntegrationSettings = {
  provider: LlmProviderKind;
  baseUrl: string;
  requestPath: string;
  model: string;
  apiKey: string;
  saveApiKey: boolean;
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
  systemPromptPrefix: string;
  debugPrompt: string;
  includeSessionContext: boolean;
  includeImages: boolean;
  extraHeadersJson: string;
  extraBodyJson: string;
};

export type AppSettings = {
  operatorName: string;
  includeFileTree: boolean;
  includeTimestamp: boolean;
  snippetCharLimit: number;
  maxSnippets: number;
  modelIntegration: ModelIntegrationSettings;
};

export type HttpDebugRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
};

export type HttpDebugResponse = {
  ok: boolean;
  status: number;
  durationMs: number;
  headers: Record<string, string>;
  body: string;
};
