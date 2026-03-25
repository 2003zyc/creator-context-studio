import { invoke } from '@tauri-apps/api/core';
import { defaultModelIntegrationSettings, normalizeModelIntegrationSettings } from './llm';
import type { AppSettings, HttpDebugRequest, HttpDebugResponse, WorkspaceState } from '../types';

declare global {
  interface Window {
    __TAURI__?: unknown;
    __TAURI_INTERNALS__?: unknown;
  }
}

const WORKSPACE_STORAGE_KEY = 'creator-context-studio-workspace';
const SETTINGS_STORAGE_KEY = 'creator-context-studio-settings';

export const defaultWorkspaceState: WorkspaceState = {
  sessions: [],
  activeSessionId: null
};

export const defaultSettings: AppSettings = {
  operatorName: '',
  includeFileTree: true,
  includeTimestamp: true,
  snippetCharLimit: 2400,
  maxSnippets: 6,
  modelIntegration: defaultModelIntegrationSettings()
};

export const isTauriRuntime = () => Boolean(window.__TAURI__ || window.__TAURI_INTERNALS__);

function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== 'object') {
    return defaultSettings;
  }

  const candidate = raw as Partial<AppSettings>;
  return {
    operatorName: typeof candidate.operatorName === 'string' ? candidate.operatorName : '',
    includeFileTree: candidate.includeFileTree !== false,
    includeTimestamp: candidate.includeTimestamp !== false,
    snippetCharLimit: clampNumber(candidate.snippetCharLimit, defaultSettings.snippetCharLimit, 600, 12000),
    maxSnippets: clampNumber(candidate.maxSnippets, defaultSettings.maxSnippets, 1, 20),
    modelIntegration: normalizeModelIntegrationSettings(candidate.modelIntegration)
  };
}

function normalizeWorkspaceState(raw: unknown): WorkspaceState {
  if (!raw || typeof raw !== 'object') {
    return defaultWorkspaceState;
  }

  const candidate = raw as Partial<WorkspaceState>;
  const sessions = Array.isArray(candidate.sessions) ? candidate.sessions : [];
  const activeSessionId =
    typeof candidate.activeSessionId === 'string' || candidate.activeSessionId === null ? candidate.activeSessionId : null;

  return {
    sessions,
    activeSessionId
  };
}

function readBrowserWorkspaceState(): WorkspaceState {
  const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
  if (!raw) {
    return defaultWorkspaceState;
  }

  try {
    return normalizeWorkspaceState(JSON.parse(raw));
  } catch {
    return defaultWorkspaceState;
  }
}

function writeBrowserWorkspaceState(state: WorkspaceState) {
  window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(state));
}

function readBrowserSettings(): AppSettings {
  const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
  if (!raw) {
    return defaultSettings;
  }

  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return defaultSettings;
  }
}

function writeBrowserSettings(settings: AppSettings) {
  const normalized = normalizeSettings(settings);
  if (!normalized.modelIntegration.saveApiKey) {
    normalized.modelIntegration = {
      ...normalized.modelIntegration,
      apiKey: ''
    };
  }

  window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
}

export async function loadWorkspaceState(): Promise<WorkspaceState> {
  if (!isTauriRuntime()) {
    return readBrowserWorkspaceState();
  }

  return normalizeWorkspaceState(await invoke<WorkspaceState>('load_workspace_state'));
}

export async function saveWorkspaceState(state: WorkspaceState): Promise<WorkspaceState> {
  if (!isTauriRuntime()) {
    const nextState = normalizeWorkspaceState(state);
    writeBrowserWorkspaceState(nextState);
    return nextState;
  }

  return normalizeWorkspaceState(await invoke<WorkspaceState>('save_workspace_state', { state }));
}

export async function loadAppSettings(): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return readBrowserSettings();
  }

  return normalizeSettings(await invoke<AppSettings>('load_app_settings'));
}

export async function saveAppSettings(settings: AppSettings): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    const nextSettings = normalizeSettings(settings);
    writeBrowserSettings(nextSettings);
    return nextSettings;
  }

  return normalizeSettings(await invoke<AppSettings>('save_app_settings', { settings }));
}

export async function debugHttpRequest(request: HttpDebugRequest): Promise<HttpDebugResponse> {
  if (!isTauriRuntime()) {
    const startedAt = performance.now();
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body
    });
    const text = await response.text();

    return {
      ok: response.ok,
      status: response.status,
      durationMs: Math.round(performance.now() - startedAt),
      headers: Object.fromEntries(response.headers.entries()),
      body: text
    };
  }

  return invoke<HttpDebugResponse>('debug_http_request', { request });
}

export function deleteBrowserWorkspace() {
  window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
}
