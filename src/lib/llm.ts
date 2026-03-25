import { buildUniversalPrompt } from './prompt';
import type {
  AppSettings,
  ClipboardImage,
  HttpDebugRequest,
  HttpDebugResponse,
  LlmProviderKind,
  ModelIntegrationSettings,
  PromptSession
} from '../types';

export type ProviderMeta = {
  id: LlmProviderKind;
  label: string;
  desc: string;
};

export type PreparedModelDebugRequest = {
  providerLabel: string;
  endpoint: string;
  request: HttpDebugRequest | null;
  previewJson: string;
  curlPreview: string;
  issues: string[];
  requestBodyBytes: number;
  includedImageCount: number;
};

const PROVIDER_META: Record<LlmProviderKind, ProviderMeta> = {
  'openai-compatible': {
    id: 'openai-compatible',
    label: 'OpenAI-compatible / Chat Completions',
    desc: '适合兼容 Chat Completions 的网关、代理层或服务。'
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Messages',
    desc: '适合 Claude / Anthropic Messages 风格接口。'
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini GenerateContent',
    desc: '适合 Gemini / Google Generative Language 风格接口。'
  }
};

export const llmProviderOptions = Object.values(PROVIDER_META);

const DEFAULT_DEBUG_PROMPT = '请先确认你已经收到上下文，并用不超过 80 字概括你会如何处理这个任务。';

const PROVIDER_PRESETS: Record<LlmProviderKind, Pick<ModelIntegrationSettings, 'baseUrl' | 'requestPath'>> = {
  'openai-compatible': {
    baseUrl: 'https://api.openai.com',
    requestPath: '/v1/chat/completions'
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com',
    requestPath: '/v1/messages'
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com',
    requestPath: '/v1beta/models/{model}:generateContent?key={apiKey}'
  }
};

function clampNumber(value: unknown, fallback: number, min: number, max: number) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, value));
}

function isProvider(value: unknown): value is LlmProviderKind {
  return value === 'openai-compatible' || value === 'anthropic' || value === 'gemini';
}

function sanitizeText(value: unknown, fallback: string) {
  return typeof value === 'string' ? value : fallback;
}

function mergePreset(provider: LlmProviderKind, current?: Partial<ModelIntegrationSettings>): ModelIntegrationSettings {
  const preset = PROVIDER_PRESETS[provider];
  return {
    provider,
    baseUrl: preset.baseUrl,
    requestPath: preset.requestPath,
    model: current?.model ?? '',
    apiKey: current?.apiKey ?? '',
    saveApiKey: current?.saveApiKey === true,
    temperature: clampNumber(current?.temperature, 0.3, 0, 2),
    maxOutputTokens: Math.round(clampNumber(current?.maxOutputTokens, 1024, 64, 32768)),
    timeoutMs: Math.round(clampNumber(current?.timeoutMs, 45000, 3000, 180000)),
    systemPromptPrefix:
      current?.systemPromptPrefix ?? '你将收到一个已经整理好的创作者上下文工作包。请先理解上下文，再给最小闭环答案。',
    debugPrompt: current?.debugPrompt ?? DEFAULT_DEBUG_PROMPT,
    includeSessionContext: current?.includeSessionContext !== false,
    includeImages: current?.includeImages !== false,
    extraHeadersJson: current?.extraHeadersJson ?? '{}',
    extraBodyJson: current?.extraBodyJson ?? '{}'
  };
}

export function defaultModelIntegrationSettings() {
  return mergePreset('openai-compatible');
}

export function withProviderPreset(provider: LlmProviderKind, current?: Partial<ModelIntegrationSettings>) {
  return mergePreset(provider, current);
}

export function normalizeModelIntegrationSettings(raw: unknown): ModelIntegrationSettings {
  if (!raw || typeof raw !== 'object') {
    return defaultModelIntegrationSettings();
  }

  const candidate = raw as Partial<ModelIntegrationSettings>;
  const provider = isProvider(candidate.provider) ? candidate.provider : 'openai-compatible';
  const merged = mergePreset(provider, candidate);

  return {
    ...merged,
    baseUrl: sanitizeText(candidate.baseUrl, merged.baseUrl).trim() || merged.baseUrl,
    requestPath: sanitizeText(candidate.requestPath, merged.requestPath).trim() || merged.requestPath,
    model: sanitizeText(candidate.model, '').trim(),
    apiKey: sanitizeText(candidate.apiKey, ''),
    saveApiKey: candidate.saveApiKey === true,
    temperature: Number(clampNumber(candidate.temperature, merged.temperature, 0, 2).toFixed(2)),
    maxOutputTokens: Math.round(clampNumber(candidate.maxOutputTokens, merged.maxOutputTokens, 64, 32768)),
    timeoutMs: Math.round(clampNumber(candidate.timeoutMs, merged.timeoutMs, 3000, 180000)),
    systemPromptPrefix: sanitizeText(candidate.systemPromptPrefix, merged.systemPromptPrefix),
    debugPrompt: sanitizeText(candidate.debugPrompt, merged.debugPrompt),
    includeSessionContext: candidate.includeSessionContext !== false,
    includeImages: candidate.includeImages !== false,
    extraHeadersJson: sanitizeText(candidate.extraHeadersJson, '{}').trim() || '{}',
    extraBodyJson: sanitizeText(candidate.extraBodyJson, '{}').trim() || '{}'
  };
}

function parseJsonObject(source: string, label: string) {
  const trimmed = source.trim();
  if (!trimmed) {
    return { value: {} as Record<string, unknown>, error: '' };
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        value: {} as Record<string, unknown>,
        error: `${label} 必须是一个 JSON 对象，例如 {"X-Debug": "1"}`
      };
    }

    return {
      value: parsed as Record<string, unknown>,
      error: ''
    };
  } catch (error) {
    return {
      value: {} as Record<string, unknown>,
      error: `${label} 解析失败：${String(error)}`
    };
  }
}

function stringifyRecord(record: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(record)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)])
  );
}

function replaceTemplate(source: string, values: Record<string, string>) {
  return source.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');
}

function joinUrl(baseUrl: string, requestPath: string) {
  const normalizedBase = baseUrl.trim();
  const normalizedPath = requestPath.trim();

  if (!normalizedPath) {
    return normalizedBase;
  }

  if (/^https?:\/\//i.test(normalizedPath)) {
    return normalizedPath;
  }

  if (!normalizedBase) {
    return normalizedPath;
  }

  return `${normalizedBase.replace(/\/$/, '')}/${normalizedPath.replace(/^\//, '')}`;
}

function safeMask(value: string) {
  if (!value) {
    return '';
  }

  if (value.length <= 8) {
    return `${value.slice(0, 2)}***${value.slice(-1)}`;
  }

  return `${value.slice(0, 4)}***${value.slice(-4)}`;
}

function maskUrl(url: string) {
  try {
    const parsed = new URL(url);
    const sensitiveKeys = ['key', 'api_key', 'apikey', 'token'];
    sensitiveKeys.forEach((key) => {
      const current = parsed.searchParams.get(key);
      if (current) {
        parsed.searchParams.set(key, safeMask(current));
      }
    });
    return parsed.toString();
  } catch {
    return url.replace(/(key=)([^&]+)/gi, (_, prefix: string, value: string) => `${prefix}${safeMask(value)}`);
  }
}

function sanitizeHeadersForPreview(headers: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => {
      const normalizedKey = key.toLowerCase();
      if (normalizedKey === 'authorization') {
        return [key, value.startsWith('Bearer ') ? `Bearer ${safeMask(value.slice(7))}` : safeMask(value)];
      }

      if (normalizedKey.includes('api-key') || normalizedKey.includes('x-api-key') || normalizedKey.includes('token')) {
        return [key, safeMask(value)];
      }

      return [key, value];
    })
  );
}

function estimateBytes(value: string) {
  return new TextEncoder().encode(value).length;
}

function imageToOpenAiPart(image: ClipboardImage) {
  return {
    type: 'image_url',
    image_url: {
      url: image.dataUrl
    }
  };
}

function dataUrlToInlineData(image: ClipboardImage) {
  const [meta, data = ''] = image.dataUrl.split(',', 2);
  const mimeType = meta.match(/data:(.*?);base64/)?.[1] ?? image.mimeType;
  return {
    mimeType,
    data
  };
}

function buildUserText(session: PromptSession, settings: AppSettings) {
  const compiledPrompt = buildUniversalPrompt(session, settings);
  const debugPrompt = settings.modelIntegration.debugPrompt.trim();

  if (!settings.modelIntegration.includeSessionContext) {
    return debugPrompt || '请回复：已连接成功。';
  }

  return [
    compiledPrompt,
    '',
    '# 调试附加说明',
    debugPrompt || DEFAULT_DEBUG_PROMPT,
    '请尽量用简短回复，优先验证接口联通、上下文格式和模型返回是否正常。'
  ].join('\n');
}

function buildSystemText(settings: AppSettings) {
  const prefix = settings.modelIntegration.systemPromptPrefix.trim();
  if (!prefix) {
    return '你会收到一个经过整理的创作者上下文工作包。请先理解上下文，再给最小闭环答案。';
  }
  return prefix;
}

function buildOpenAiCompatibleRequest(session: PromptSession, settings: AppSettings, extraHeaders: Record<string, string>, extraBody: Record<string, unknown>): HttpDebugRequest {
  const modelSettings = settings.modelIntegration;
  const url = joinUrl(modelSettings.baseUrl, replaceTemplate(modelSettings.requestPath, { model: modelSettings.model, apiKey: modelSettings.apiKey }));
  const content = [
    {
      type: 'text',
      text: buildUserText(session, settings)
    },
    ...(modelSettings.includeImages ? session.clipboardImages.map(imageToOpenAiPart) : [])
  ];

  const body = {
    model: modelSettings.model,
    temperature: modelSettings.temperature,
    max_tokens: modelSettings.maxOutputTokens,
    messages: [
      {
        role: 'system',
        content: buildSystemText(settings)
      },
      {
        role: 'user',
        content
      }
    ],
    ...extraBody
  };

  const headers = {
    'Content-Type': 'application/json',
    ...(modelSettings.apiKey.trim() ? { Authorization: `Bearer ${modelSettings.apiKey.trim()}` } : {}),
    ...extraHeaders
  };

  return {
    method: 'POST',
    url,
    headers,
    body: JSON.stringify(body, null, 2),
    timeoutMs: modelSettings.timeoutMs
  };
}

function buildAnthropicRequest(session: PromptSession, settings: AppSettings, extraHeaders: Record<string, string>, extraBody: Record<string, unknown>): HttpDebugRequest {
  const modelSettings = settings.modelIntegration;
  const url = joinUrl(modelSettings.baseUrl, replaceTemplate(modelSettings.requestPath, { model: modelSettings.model, apiKey: modelSettings.apiKey }));
  const content = [
    {
      type: 'text',
      text: buildUserText(session, settings)
    },
    ...(modelSettings.includeImages
      ? session.clipboardImages.map((image) => ({
          type: 'image',
          source: {
            type: 'base64',
            media_type: image.mimeType,
            data: dataUrlToInlineData(image).data
          }
        }))
      : [])
  ];

  const body = {
    model: modelSettings.model,
    system: buildSystemText(settings),
    temperature: modelSettings.temperature,
    max_tokens: modelSettings.maxOutputTokens,
    messages: [
      {
        role: 'user',
        content
      }
    ],
    ...extraBody
  };

  const headers = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    ...(modelSettings.apiKey.trim() ? { 'x-api-key': modelSettings.apiKey.trim() } : {}),
    ...extraHeaders
  };

  return {
    method: 'POST',
    url,
    headers,
    body: JSON.stringify(body, null, 2),
    timeoutMs: modelSettings.timeoutMs
  };
}

function buildGeminiRequest(session: PromptSession, settings: AppSettings, extraHeaders: Record<string, string>, extraBody: Record<string, unknown>): HttpDebugRequest {
  const modelSettings = settings.modelIntegration;
  const requestPath = replaceTemplate(modelSettings.requestPath, {
    model: encodeURIComponent(modelSettings.model),
    apiKey: encodeURIComponent(modelSettings.apiKey)
  });
  const url = joinUrl(modelSettings.baseUrl, requestPath);
  const parts = [
    {
      text: buildUserText(session, settings)
    },
    ...(modelSettings.includeImages
      ? session.clipboardImages.map((image) => ({
          inlineData: dataUrlToInlineData(image)
        }))
      : [])
  ];

  const body = {
    systemInstruction: {
      parts: [{ text: buildSystemText(settings) }]
    },
    contents: [
      {
        role: 'user',
        parts
      }
    ],
    generationConfig: {
      temperature: modelSettings.temperature,
      maxOutputTokens: modelSettings.maxOutputTokens
    },
    ...extraBody
  };

  const headers = {
    'Content-Type': 'application/json',
    ...extraHeaders
  };

  return {
    method: 'POST',
    url,
    headers,
    body: JSON.stringify(body, null, 2),
    timeoutMs: modelSettings.timeoutMs
  };
}

function buildCurlPreview(request: HttpDebugRequest) {
  const headers = sanitizeHeadersForPreview(request.headers);
  const continuation = '\\';
  const lines = [`curl "${maskUrl(request.url)}" ${continuation}`];
  lines.push(`  -X ${request.method.toUpperCase()} ${continuation}`);

  Object.entries(headers).forEach(([key, value]) => {
    lines.push(`  -H "${String(key).replace(/"/g, '\\"')}: ${String(value).replace(/"/g, '\\"')}" ${continuation}`);
  });

  lines.push('  --data-binary @request-body.json');
  return lines.join('\n');
}

export function buildModelDebugRequest(session: PromptSession, settings: AppSettings): PreparedModelDebugRequest {
  const modelSettings = settings.modelIntegration;
  const issues: string[] = [];

  if (!modelSettings.baseUrl.trim()) {
    issues.push('还没有填写 Base URL。');
  }

  if (!modelSettings.requestPath.trim()) {
    issues.push('还没有填写 Request Path。');
  }

  if (!modelSettings.model.trim()) {
    issues.push('还没有填写模型 ID。');
  }

  const headerParse = parseJsonObject(modelSettings.extraHeadersJson, '附加请求头');
  const bodyParse = parseJsonObject(modelSettings.extraBodyJson, '附加 Body');

  if (headerParse.error) {
    issues.push(headerParse.error);
  }

  if (bodyParse.error) {
    issues.push(bodyParse.error);
  }

  let request: HttpDebugRequest | null = null;

  if (issues.length === 0) {
    const extraHeaders = stringifyRecord(headerParse.value);
    const extraBody = bodyParse.value;

    switch (modelSettings.provider) {
      case 'anthropic':
        request = buildAnthropicRequest(session, settings, extraHeaders, extraBody);
        break;
      case 'gemini':
        request = buildGeminiRequest(session, settings, extraHeaders, extraBody);
        break;
      default:
        request = buildOpenAiCompatibleRequest(session, settings, extraHeaders, extraBody);
        break;
    }
  }

  const previewPayload = request
    ? {
        ...request,
        url: maskUrl(request.url),
        headers: sanitizeHeadersForPreview(request.headers)
      }
    : {
        provider: PROVIDER_META[modelSettings.provider].label,
        note: '当前配置还不完整，无法生成请求。',
        issues
      };

  return {
    providerLabel: PROVIDER_META[modelSettings.provider].label,
    endpoint: request ? maskUrl(request.url) : joinUrl(modelSettings.baseUrl, modelSettings.requestPath),
    request,
    previewJson: JSON.stringify(previewPayload, null, 2),
    curlPreview: request ? buildCurlPreview(request) : '请先补齐 Base URL、Request Path 与模型 ID。',
    issues,
    requestBodyBytes: request ? estimateBytes(request.body) : 0,
    includedImageCount: request && modelSettings.includeImages ? session.clipboardImages.length : 0
  };
}

export function prettyResponseBody(body: string) {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

export function extractAssistantText(provider: LlmProviderKind, body: string) {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;

    if (provider === 'anthropic') {
      const content = Array.isArray(parsed.content) ? parsed.content : [];
      const texts = content
        .filter((part): part is Record<string, unknown> => Boolean(part && typeof part === 'object'))
        .filter((part) => part.type === 'text')
        .map((part) => String(part.text ?? ''))
        .filter(Boolean);
      if (texts.length > 0) {
        return texts.join('\n\n');
      }
    }

    if (provider === 'gemini') {
      const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];
      const first = candidates[0] as Record<string, unknown> | undefined;
      const content = first && typeof first.content === 'object' ? (first.content as Record<string, unknown>) : undefined;
      const parts = Array.isArray(content?.parts) ? content?.parts : [];
      const texts = parts
        .filter((part): part is Record<string, unknown> => Boolean(part && typeof part === 'object'))
        .map((part) => String(part.text ?? ''))
        .filter(Boolean);
      if (texts.length > 0) {
        return texts.join('\n\n');
      }
    }

    const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
    const firstChoice = choices[0] as Record<string, unknown> | undefined;
    const message = firstChoice && typeof firstChoice.message === 'object' ? (firstChoice.message as Record<string, unknown>) : undefined;
    const content = message?.content;

    if (typeof content === 'string') {
      return content;
    }

    if (Array.isArray(content)) {
      const texts = content
        .filter((part): part is Record<string, unknown> => Boolean(part && typeof part === 'object'))
        .map((part) => String(part.text ?? ''))
        .filter(Boolean);
      if (texts.length > 0) {
        return texts.join('\n\n');
      }
    }

    const error = parsed.error;
    if (typeof error === 'string') {
      return error;
    }

    if (error && typeof error === 'object' && 'message' in error) {
      return String((error as { message?: unknown }).message ?? '');
    }

    return '';
  } catch {
    return '';
  }
}

export function formatHttpResultSummary(response: HttpDebugResponse) {
  return `HTTP ${response.status} · ${response.durationMs} ms${response.ok ? ' · 成功' : ' · 失败'}`;
}

export function getProviderLabel(provider: LlmProviderKind) {
  return PROVIDER_META[provider].label;
}
