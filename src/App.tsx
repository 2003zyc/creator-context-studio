import { useEffect, useMemo, useRef, useState } from 'react';
import {
  debugHttpRequest,
  defaultSettings,
  defaultWorkspaceState,
  isTauriRuntime,
  loadAppSettings,
  loadWorkspaceState,
  saveAppSettings,
  saveWorkspaceState
} from './lib/api';
import { createFolderSnapshot, formatBytes, toClipboardImage } from './lib/context';
import {
  buildModelDebugRequest,
  extractAssistantText,
  formatHttpResultSummary,
  llmProviderOptions,
  prettyResponseBody,
  withProviderPreset
} from './lib/llm';
import { buildExecutionChecklist, buildReadinessTips, buildStructuredPayload, buildUniversalPrompt } from './lib/prompt';
import type {
  AppSettings,
  AppView,
  ModelIntegrationSettings,
  ModelTarget,
  OutputTone,
  PromptSession,
  WorkspaceState
} from './types';

type OutputTab = 'prompt' | 'payload' | 'checklist';

type DebugRunState = {
  executedAt: string;
  endpoint: string;
  summary: string;
  extractedText: string;
  prettyBody: string;
};

const viewMeta: Array<{ id: AppView; label: string; desc: string }> = [
  { id: 'workspace', label: '工作台', desc: '导入目录、剪贴板与多模态素材' },
  { id: 'settings', label: '设置', desc: '输出偏好、文件规则、模型接入' },
  { id: 'roadmap', label: '路线图', desc: '产品思路、Adapter 与 Agent 规划' }
];

const modelOptions: Array<{ id: ModelTarget; label: string; desc: string }> = [
  { id: 'universal', label: '通用', desc: '适合大多数聊天模型' },
  { id: 'codex', label: 'Codex', desc: '偏工程实现与改代码' },
  { id: 'claude', label: 'Claude', desc: '偏长上下文分析与拆解' },
  { id: 'gemini', label: 'Gemini', desc: '偏多模态素材理解' }
];

const toneOptions: Array<{ id: OutputTone; label: string; desc: string }> = [
  { id: 'precise', label: '精确克制', desc: '优先清晰、紧凑、少废话' },
  { id: 'action', label: '执行导向', desc: '优先步骤、文件、动作清单' }
];

function createId(prefix: string) {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function createEmptySession(): PromptSession {
  const now = new Date().toISOString();
  return {
    id: createId('session'),
    title: '新的上下文会话',
    goal: '',
    outputRequirement: '请输出：理解摘要、最小闭环方案、修改清单、验证方式、风险与下一步。',
    manualText: '',
    additionalNotes: '',
    clipboardText: '',
    clipboardImages: [],
    folderSnapshot: null,
    modelTarget: 'universal',
    outputTone: 'action',
    createdAt: now,
    updatedAt: now
  };
}

function sortSessions(sessions: PromptSession[]) {
  return [...sessions].sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
}

function ensureWorkspaceState(state: WorkspaceState) {
  const sessions = state.sessions.length > 0 ? sortSessions(state.sessions) : [createEmptySession()];
  const activeSessionId = sessions.some((session) => session.id === state.activeSessionId)
    ? state.activeSessionId
    : sessions[0].id;

  return {
    sessions,
    activeSessionId
  } satisfies WorkspaceState;
}

function formatTime(value: string) {
  return new Date(value).toLocaleString();
}

function slugifyFilename(value: string) {
  return (
    value
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'creator-context'
  );
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function numericOrFallback(valueText: string, fallback: number) {
  const parsed = Number(valueText);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function App() {
  const [view, setView] = useState<AppView>('workspace');
  const [workspace, setWorkspace] = useState<WorkspaceState>(defaultWorkspaceState);
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [statusText, setStatusText] = useState('正在恢复本地数据...');
  const [errorText, setErrorText] = useState('');
  const [outputTab, setOutputTab] = useState<OutputTab>('prompt');
  const [isBusy, setIsBusy] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isDebugging, setIsDebugging] = useState(false);
  const [debugErrorText, setDebugErrorText] = useState('');
  const [debugRun, setDebugRun] = useState<DebugRunState | null>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const folderInput = folderInputRef.current;
    if (folderInput) {
      folderInput.setAttribute('webkitdirectory', '');
      folderInput.setAttribute('directory', '');
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [loadedWorkspace, loadedSettings] = await Promise.all([loadWorkspaceState(), loadAppSettings()]);
        setWorkspace(ensureWorkspaceState(loadedWorkspace));
        setSettings(loadedSettings);
        setStatusText('已恢复本地工作区和设置');
      } catch (error) {
        setWorkspace(ensureWorkspaceState(defaultWorkspaceState));
        setSettings(defaultSettings);
        setErrorText(`读取失败：${String(error)}`);
        setStatusText('读取本地数据失败，已回退到默认工作区');
      } finally {
        setIsHydrated(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (!isHydrated) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          await saveWorkspaceState(workspace);
          setStatusText('工作区已自动保存');
        } catch (error) {
          setErrorText(`保存工作区失败：${String(error)}`);
          setStatusText('工作区保存失败');
        }
      })();
    }, 400);

    return () => window.clearTimeout(timer);
  }, [workspace, isHydrated]);

  useEffect(() => {
    if (!isHydrated) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          await saveAppSettings(settings);
        } catch (error) {
          setErrorText(`保存设置失败：${String(error)}`);
          setStatusText('设置保存失败');
        }
      })();
    }, 400);

    return () => window.clearTimeout(timer);
  }, [settings, isHydrated]);

  const normalizedWorkspace = ensureWorkspaceState(workspace);
  const sessions = normalizedWorkspace.sessions;
  const activeSession = sessions.find((session) => session.id === normalizedWorkspace.activeSessionId) ?? sessions[0];

  const universalPrompt = useMemo(() => buildUniversalPrompt(activeSession, settings), [activeSession, settings]);
  const structuredPayload = useMemo(() => buildStructuredPayload(activeSession, settings), [activeSession, settings]);
  const executionChecklist = useMemo(() => buildExecutionChecklist(activeSession, settings), [activeSession, settings]);
  const readinessTips = useMemo(() => buildReadinessTips(activeSession), [activeSession]);
  const debugRequest = useMemo(() => buildModelDebugRequest(activeSession, settings), [activeSession, settings]);

  const activeOutput =
    outputTab === 'payload' ? structuredPayload : outputTab === 'checklist' ? executionChecklist : universalPrompt;
  const modelIntegration = settings.modelIntegration;
  const providerMeta = llmProviderOptions.find((option) => option.id === modelIntegration.provider) ?? llmProviderOptions[0];

  const setField = <K extends keyof PromptSession>(key: K, value: PromptSession[K]) => {
    setWorkspace((current) => {
      const next = ensureWorkspaceState(current);
      const updatedSessions = sortSessions(
        next.sessions.map((session) =>
          session.id === next.activeSessionId
            ? {
                ...session,
                [key]: value,
                updatedAt: new Date().toISOString()
              }
            : session
        )
      );

      return {
        sessions: updatedSessions,
        activeSessionId: next.activeSessionId
      };
    });
  };

  const patchActiveSession = (producer: (session: PromptSession) => PromptSession) => {
    setWorkspace((current) => {
      const next = ensureWorkspaceState(current);
      const updatedSessions = sortSessions(
        next.sessions.map((session) =>
          session.id === next.activeSessionId
            ? {
                ...producer(session),
                updatedAt: new Date().toISOString()
              }
            : session
        )
      );

      return {
        sessions: updatedSessions,
        activeSessionId: next.activeSessionId
      };
    });
  };

  const patchModelIntegration = (
    producer:
      | Partial<ModelIntegrationSettings>
      | ((current: ModelIntegrationSettings) => ModelIntegrationSettings)
  ) => {
    setSettings((current) => ({
      ...current,
      modelIntegration:
        typeof producer === 'function'
          ? producer(current.modelIntegration)
          : {
              ...current.modelIntegration,
              ...producer
            }
    }));
  };

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setStatusText(`${label}已复制到剪贴板`);
      setErrorText('');
    } catch (error) {
      setErrorText(`复制失败：${String(error)}`);
      setStatusText('复制失败');
    }
  };

  const handleCreateSession = () => {
    const nextSession = createEmptySession();
    setWorkspace((current) => {
      const next = ensureWorkspaceState(current);
      return {
        sessions: sortSessions([nextSession, ...next.sessions]),
        activeSessionId: nextSession.id
      };
    });
    setStatusText('已新建一个上下文会话');
    setErrorText('');
    setView('workspace');
  };

  const handleDeleteSession = () => {
    const confirmed = window.confirm(`确认删除“${activeSession.title}”吗？此操作不可撤销。`);
    if (!confirmed) {
      return;
    }

    setWorkspace((current) => {
      const next = ensureWorkspaceState(current);
      const remaining = next.sessions.filter((session) => session.id !== next.activeSessionId);
      if (remaining.length === 0) {
        const fallbackSession = createEmptySession();
        return {
          sessions: [fallbackSession],
          activeSessionId: fallbackSession.id
        };
      }

      return {
        sessions: sortSessions(remaining),
        activeSessionId: remaining[0].id
      };
    });
    setStatusText('已删除当前会话');
    setErrorText('');
  };

  const handleFolderImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    event.target.value = '';

    if (!files || files.length === 0) {
      return;
    }

    setIsBusy(true);
    setErrorText('');
    setStatusText('正在分析项目目录...');

    try {
      const snapshot = await createFolderSnapshot(files, settings);
      if (!snapshot) {
        setStatusText('目录为空，未生成上下文快照');
        return;
      }

      patchActiveSession((session) => ({
        ...session,
        title: session.title === '新的上下文会话' || !session.title.trim() ? snapshot.rootName : session.title,
        folderSnapshot: snapshot
      }));
      setStatusText(`已导入目录：${snapshot.rootName}`);
    } catch (error) {
      setErrorText(`分析目录失败：${String(error)}`);
      setStatusText('目录分析失败');
    } finally {
      setIsBusy(false);
    }
  };

  const handleReadClipboardText = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setStatusText('剪贴板里没有可读取的文本');
        return;
      }

      patchActiveSession((session) => ({
        ...session,
        clipboardText: text.trim()
      }));
      setStatusText('已读取系统剪贴板文本');
      setErrorText('');
    } catch (error) {
      setErrorText(`读取剪贴板失败：${String(error)}`);
      setStatusText('读取剪贴板失败，请改用粘贴区或手动输入');
    }
  };

  const appendImages = async (files: File[]) => {
    if (files.length === 0) {
      return;
    }

    setIsBusy(true);
    setErrorText('');
    setStatusText('正在处理图片素材...');

    try {
      const images = await Promise.all(files.map((file, index) => toClipboardImage(file, index)));
      patchActiveSession((session) => ({
        ...session,
        clipboardImages: [...session.clipboardImages, ...images]
      }));
      setStatusText(`已加入 ${images.length} 张图片素材`);
    } catch (error) {
      setErrorText(`处理图片失败：${String(error)}`);
      setStatusText('图片处理失败');
    } finally {
      setIsBusy(false);
    }
  };

  const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    await appendImages(files);
  };

  const handlePaste = async (event: React.ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    const clipboardText = event.clipboardData.getData('text/plain').trim();
    const imageFiles = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));

    if (clipboardText) {
      patchActiveSession((session) => ({
        ...session,
        clipboardText: session.clipboardText.trim() ? `${session.clipboardText.trim()}\n\n${clipboardText}` : clipboardText
      }));
      setStatusText('已从粘贴板捕获文本');
    }

    if (imageFiles.length > 0) {
      await appendImages(imageFiles);
      return;
    }

    if (!clipboardText) {
      setStatusText('没有检测到可粘贴的文本或图片');
    }
  };

  const handleDownloadOutput = () => {
    const base = slugifyFilename(activeSession.title);
    const filename =
      outputTab === 'payload' ? `${base}.multimodal.json` : outputTab === 'checklist' ? `${base}.agent-checklist.md` : `${base}.prompt.md`;
    downloadTextFile(filename, activeOutput);
    setStatusText(`已导出 ${filename}`);
  };

  const handleRemoveImage = (imageId: string) => {
    patchActiveSession((session) => ({
      ...session,
      clipboardImages: session.clipboardImages.filter((image) => image.id !== imageId)
    }));
    setStatusText('已移除图片素材');
  };

  const handleRunDebug = async () => {
    if (!debugRequest.request) {
      setDebugErrorText(debugRequest.issues.join(' '));
      setStatusText('模型调试配置还不完整');
      return;
    }

    setIsDebugging(true);
    setDebugErrorText('');
    setStatusText('正在发起模型调试请求...');

    try {
      const response = await debugHttpRequest(debugRequest.request);
      const extractedText = extractAssistantText(modelIntegration.provider, response.body);
      const prettyBody = prettyResponseBody(response.body);
      setDebugRun({
        executedAt: new Date().toISOString(),
        endpoint: debugRequest.endpoint,
        summary: formatHttpResultSummary(response),
        extractedText,
        prettyBody
      });
      setStatusText(`模型调试完成：${response.status}`);
    } catch (error) {
      setDebugErrorText(`调试请求失败：${String(error)}`);
      setStatusText('模型调试失败');
    } finally {
      setIsDebugging(false);
    }
  };

  const runtimeModeText = isTauriRuntime() ? '桌面版代理调试（推荐）' : '浏览器 fetch 调试（可能被 CORS 阻止）';

  return (
    <div className="app-shell">
      <header className="app-header card">
        <div>
          <p className="eyebrow">Creator Context Studio</p>
          <h1>创作上下文编排台</h1>
          <p className="hero-copy">
            把项目目录、剪贴板文本、图片和手动补充整理成多模态 Prompt，并且允许用户自主接入大模型接口，直接在桌面端做请求预览与联通调试。
          </p>
        </div>
        <div className="status-box">
          <span className="status-chip">{isBusy || isDebugging ? '处理中' : '就绪'}</span>
          <p>{statusText}</p>
          {errorText ? <p className="error-text">{errorText}</p> : null}
          {debugErrorText ? <p className="error-text">{debugErrorText}</p> : null}
        </div>
      </header>

      <nav className="view-tabs">
        {viewMeta.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`tab-button ${view === entry.id ? 'is-active' : ''}`}
            onClick={() => setView(entry.id)}
          >
            <strong>{entry.label}</strong>
            <span>{entry.desc}</span>
          </button>
        ))}
      </nav>

      {view === 'workspace' ? (
        <div className="workspace-grid">
          <aside className="card session-panel">
            <div className="section-head">
              <div>
                <h2>会话</h2>
                <p>一个会话对应一次喂给 AI 的上下文整理。</p>
              </div>
              <button type="button" onClick={handleCreateSession}>
                新建会话
              </button>
            </div>

            <div className="session-list">
              {sessions.map((session) => {
                const fileCount = session.folderSnapshot?.includedFileCount ?? 0;
                return (
                  <button
                    key={session.id}
                    type="button"
                    className={`session-item ${session.id === activeSession.id ? 'is-selected' : ''}`}
                    onClick={() => setWorkspace((current) => ({ ...ensureWorkspaceState(current), activeSessionId: session.id }))}
                  >
                    <strong>{session.title}</strong>
                    <span>
                      {fileCount} 个文件 / {session.clipboardImages.length} 张图
                    </span>
                    <span>更新于 {formatTime(session.updatedAt)}</span>
                  </button>
                );
              })}
            </div>

            <div className="inline-actions">
              <button type="button" className="ghost-button" onClick={handleDeleteSession}>
                删除当前会话
              </button>
            </div>

            <div className="mini-note">
              <p>建议一条会话只服务一个明确目标：例如“让 AI 接手这个仓库继续改”或“让 AI 根据素材写出脚本 / 文案 / 方案”。</p>
            </div>
          </aside>

          <section className="stack-column">
            <div className="card section-card">
              <div className="section-head">
                <div>
                  <h2>1. 会话设定</h2>
                  <p>先说明这次想让 AI 干什么，再决定偏工程还是偏内容。</p>
                </div>
              </div>

              <div className="form-grid two-columns">
                <label>
                  会话标题
                  <input value={activeSession.title} onChange={(event) => setField('title', event.target.value)} />
                </label>

                <label>
                  目标模型
                  <select value={activeSession.modelTarget} onChange={(event) => setField('modelTarget', event.target.value as ModelTarget)}>
                    {modelOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label} · {option.desc}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  输出风格
                  <select value={activeSession.outputTone} onChange={(event) => setField('outputTone', event.target.value as OutputTone)}>
                    {toneOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label} · {option.desc}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  期望输出
                  <textarea rows={4} value={activeSession.outputRequirement} onChange={(event) => setField('outputRequirement', event.target.value)} />
                </label>

                <label className="full-span">
                  本次想让 AI 完成什么
                  <textarea rows={4} value={activeSession.goal} onChange={(event) => setField('goal', event.target.value)} />
                </label>

                <label className="full-span">
                  手动补充正文
                  <textarea rows={6} value={activeSession.manualText} onChange={(event) => setField('manualText', event.target.value)} />
                </label>

                <label className="full-span">
                  额外说明 / 风格 / 限制条件
                  <textarea rows={4} value={activeSession.additionalNotes} onChange={(event) => setField('additionalNotes', event.target.value)} />
                </label>
              </div>
            </div>

            <div className="card section-card">
              <div className="section-head">
                <div>
                  <h2>2. 项目目录</h2>
                  <p>通过目录树和关键文件片段，让模型先理解创作者当前在做什么。</p>
                </div>
                <div className="inline-actions">
                  <button type="button" onClick={() => folderInputRef.current?.click()} disabled={isBusy}>
                    导入项目文件夹
                  </button>
                  <button type="button" className="ghost-button" onClick={() => setField('folderSnapshot', null)}>
                    清空目录
                  </button>
                </div>
              </div>

              <input ref={folderInputRef} type="file" className="hidden-input" multiple onChange={handleFolderImport} />

              {activeSession.folderSnapshot ? (
                <>
                  <div className="stats-grid">
                    <article className="stat-card">
                      <span>根目录</span>
                      <strong>{activeSession.folderSnapshot.rootName}</strong>
                    </article>
                    <article className="stat-card">
                      <span>文件数</span>
                      <strong>{activeSession.folderSnapshot.fileCount}</strong>
                    </article>
                    <article className="stat-card">
                      <span>纳入分析</span>
                      <strong>{activeSession.folderSnapshot.includedFileCount}</strong>
                    </article>
                    <article className="stat-card">
                      <span>已忽略</span>
                      <strong>{activeSession.folderSnapshot.ignoredCount}</strong>
                    </article>
                  </div>

                  <div className="preview-block">
                    <div className="preview-head">
                      <h3>目录树</h3>
                      <span>抓取于 {formatTime(activeSession.folderSnapshot.capturedAt)}</span>
                    </div>
                    <pre>{activeSession.folderSnapshot.tree}</pre>
                  </div>

                  <div className="snippet-grid">
                    {activeSession.folderSnapshot.snippets.map((snippet) => (
                      <article key={snippet.id} className="snippet-card">
                        <div className="snippet-head">
                          <strong>{snippet.path}</strong>
                          <span>
                            {snippet.charCount} 字符{snippet.truncated ? ' · 已截断' : ''}
                          </span>
                        </div>
                        <pre>{snippet.content}</pre>
                      </article>
                    ))}
                  </div>
                </>
              ) : (
                <div className="empty-state">
                  <p>还没有导入目录。这里建议直接选择创作者当前项目的根文件夹。</p>
                  <p>系统会自动忽略 `node_modules`、`.git`、`dist`、`build`、`target` 等噪音目录，并抽取关键文本文件。</p>
                </div>
              )}
            </div>

            <div className="card section-card">
              <div className="section-head">
                <div>
                  <h2>3. 剪贴板与多模态素材</h2>
                  <p>支持粘贴文本、截图或参考图，把零散线索变成结构化上下文。</p>
                </div>
                <div className="inline-actions">
                  <button type="button" onClick={handleReadClipboardText}>
                    读取剪贴板文本
                  </button>
                  <button type="button" onClick={() => imageInputRef.current?.click()}>
                    导入参考图片
                  </button>
                </div>
              </div>

              <input ref={imageInputRef} type="file" accept="image/*" className="hidden-input" multiple onChange={handleImageUpload} />

              <div className="paste-zone" tabIndex={0} onPaste={handlePaste}>
                把焦点放到这里后，直接按 <strong>Ctrl / Cmd + V</strong>，可以粘贴文本或图片。
              </div>

              <label>
                剪贴板文本
                <textarea rows={6} value={activeSession.clipboardText} onChange={(event) => setField('clipboardText', event.target.value)} />
              </label>

              {activeSession.clipboardImages.length > 0 ? (
                <div className="image-grid">
                  {activeSession.clipboardImages.map((image) => (
                    <article key={image.id} className="image-card">
                      <img src={image.dataUrl} alt={image.name} />
                      <div>
                        <strong>{image.name}</strong>
                        <span>
                          {image.width} × {image.height} · {formatBytes(image.size)}
                        </span>
                      </div>
                      <button type="button" className="ghost-button" onClick={() => handleRemoveImage(image.id)}>
                        移除
                      </button>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state compact">
                  <p>当前没有图片素材。可以贴截图、界面草图、参考图、流程图等。</p>
                </div>
              )}
            </div>
          </section>

          <section className="card output-panel">
            <div className="section-head">
              <div>
                <h2>4. Prompt 结果</h2>
                <p>当前会输出三种形态：通用 Prompt、多模态 JSON、集成 Agent 执行清单。</p>
              </div>
              <div className="inline-actions">
                <button type="button" onClick={() => void copyText(activeOutput, '当前输出')}>
                  复制当前输出
                </button>
                <button type="button" className="ghost-button" onClick={handleDownloadOutput}>
                  导出当前输出
                </button>
              </div>
            </div>

            <div className="tip-stack">
              {readinessTips.map((tip) => (
                <p key={tip} className="tip-pill">
                  {tip}
                </p>
              ))}
            </div>

            <div className="output-tabs">
              <button type="button" className={outputTab === 'prompt' ? 'is-active' : ''} onClick={() => setOutputTab('prompt')}>
                通用 Prompt
              </button>
              <button type="button" className={outputTab === 'payload' ? 'is-active' : ''} onClick={() => setOutputTab('payload')}>
                多模态 JSON
              </button>
              <button type="button" className={outputTab === 'checklist' ? 'is-active' : ''} onClick={() => setOutputTab('checklist')}>
                执行清单
              </button>
            </div>

            <textarea className="output-area" readOnly value={activeOutput} />

            <div className="panel-divider" />

            <div className="section-head no-margin-bottom">
              <div>
                <h2>5. 模型接入与调试</h2>
                <p>当前使用 {providerMeta.label}，可直接预览请求并发起一次真实调试请求。</p>
              </div>
              <div className="inline-actions">
                <button type="button" onClick={() => void copyText(debugRequest.previewJson, '请求预览')}>
                  复制请求预览
                </button>
                <button type="button" className="ghost-button" onClick={() => void copyText(debugRequest.curlPreview, 'cURL 预览')}>
                  复制 cURL 预览
                </button>
                <button type="button" onClick={handleRunDebug} disabled={isDebugging || !debugRequest.request}>
                  {isDebugging ? '调试中...' : '发起调试请求'}
                </button>
              </div>
            </div>

            <div className="stats-grid compact-grid">
              <article className="stat-card">
                <span>接口风格</span>
                <strong>{providerMeta.label}</strong>
              </article>
              <article className="stat-card">
                <span>运行模式</span>
                <strong>{runtimeModeText}</strong>
              </article>
              <article className="stat-card">
                <span>请求体大小</span>
                <strong>{debugRequest.requestBodyBytes} B</strong>
              </article>
              <article className="stat-card">
                <span>图片纳入数</span>
                <strong>{debugRequest.includedImageCount}</strong>
              </article>
            </div>

            <div className="mini-note">
              <p>当前目标端点：{debugRequest.endpoint || '未生成'}</p>
              <p>桌面版会通过 Rust 后端代理联网；如果你只是打开浏览器版，调试请求可能会被目标服务的 CORS 策略拦截。</p>
            </div>

            {debugRequest.issues.length > 0 ? (
              <div className="warning-stack">
                {debugRequest.issues.map((issue) => (
                  <p key={issue} className="warning-pill">
                    {issue}
                  </p>
                ))}
              </div>
            ) : null}

            <div className="form-grid">
              <label>
                请求预览（已自动隐藏凭证）
                <textarea className="code-area compact-code" rows={16} readOnly value={debugRequest.previewJson} />
              </label>

              <label>
                cURL 预览
                <textarea className="code-area compact-code" rows={10} readOnly value={debugRequest.curlPreview} />
              </label>
            </div>

            {debugRun ? (
              <div className="debug-result-grid">
                <div className="preview-block">
                  <div className="preview-head">
                    <h3>最近一次调试结果</h3>
                    <span>{formatTime(debugRun.executedAt)}</span>
                  </div>
                  <p className="result-summary">{debugRun.summary}</p>
                  <p className="muted-text">端点：{debugRun.endpoint}</p>
                </div>

                <label>
                  提取到的模型文本
                  <textarea
                    className="code-area"
                    rows={8}
                    readOnly
                    value={debugRun.extractedText || '当前返回里没有直接提取到文本内容，请查看下面的原始响应。'}
                  />
                </label>

                <label>
                  原始响应（格式化后）
                  <textarea className="code-area" rows={18} readOnly value={debugRun.prettyBody} />
                </label>
              </div>
            ) : (
              <div className="empty-state compact">
                <p>还没有跑过调试请求。先到“设置”页填好模型接口，再回来点“发起调试请求”。</p>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {view === 'settings' ? (
        <main className="settings-layout">
          <section className="card section-card">
            <div className="section-head">
              <div>
                <h2>全局设置</h2>
                <p>这些选项会影响后续目录抽取和 Prompt 组织方式。</p>
              </div>
            </div>

            <div className="form-grid two-columns">
              <label>
                操作者名称
                <input value={settings.operatorName} onChange={(event) => setSettings((current) => ({ ...current, operatorName: event.target.value }))} />
              </label>

              <label>
                每次最多抽取的关键文件数
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={settings.maxSnippets}
                  onChange={(event) =>
                    setSettings((current) => ({
                      ...current,
                      maxSnippets: Math.min(20, Math.max(1, numericOrFallback(event.target.value, current.maxSnippets)))
                    }))
                  }
                />
              </label>

              <label>
                单文件最大字符数
                <input
                  type="number"
                  min={600}
                  max={12000}
                  value={settings.snippetCharLimit}
                  onChange={(event) =>
                    setSettings((current) => ({
                      ...current,
                      snippetCharLimit: Math.min(12000, Math.max(600, numericOrFallback(event.target.value, current.snippetCharLimit)))
                    }))
                  }
                />
              </label>

              <label className="checkbox-row">
                <input type="checkbox" checked={settings.includeFileTree} onChange={(event) => setSettings((current) => ({ ...current, includeFileTree: event.target.checked }))} />
                <span>把完整目录树写进最终 Prompt</span>
              </label>

              <label className="checkbox-row">
                <input type="checkbox" checked={settings.includeTimestamp} onChange={(event) => setSettings((current) => ({ ...current, includeTimestamp: event.target.checked }))} />
                <span>在 Prompt 元信息里包含生成时间</span>
              </label>
            </div>
          </section>

          <section className="card section-card">
            <div className="section-head">
              <div>
                <h2>模型接入设置</h2>
                <p>给用户一个可切换的大模型 Adapter 层：选接口风格、填 Base URL / Path / 模型名 / Key，然后直接调试。</p>
              </div>
            </div>

            <div className="form-grid two-columns">
              <label>
                接口风格
                <select
                  value={modelIntegration.provider}
                  onChange={(event) => {
                    const provider = event.target.value as ModelIntegrationSettings['provider'];
                    patchModelIntegration((current) => withProviderPreset(provider, current));
                    setStatusText(`已切换接口风格：${provider}`);
                  }}
                >
                  {llmProviderOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label} · {option.desc}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                当前调试模式
                <input readOnly value={runtimeModeText} />
              </label>

              <label>
                Base URL
                <input value={modelIntegration.baseUrl} onChange={(event) => patchModelIntegration({ baseUrl: event.target.value })} placeholder="例如 https://api.openai.com" />
              </label>

              <label>
                Request Path / 模板
                <input value={modelIntegration.requestPath} onChange={(event) => patchModelIntegration({ requestPath: event.target.value })} placeholder="例如 /v1/chat/completions 或 /v1beta/models/{model}:generateContent?key={apiKey}" />
              </label>

              <label>
                模型 ID
                <input value={modelIntegration.model} onChange={(event) => patchModelIntegration({ model: event.target.value })} placeholder="例如 gpt-4o-mini / claude / gemini 模型名" />
              </label>

              <label>
                API Key
                <input type="password" value={modelIntegration.apiKey} onChange={(event) => patchModelIntegration({ apiKey: event.target.value })} placeholder="如果你的服务需要鉴权，就填在这里" />
              </label>

              <label>
                Temperature
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={modelIntegration.temperature}
                  onChange={(event) => patchModelIntegration({ temperature: Number(clampNumber(numericOrFallback(event.target.value, modelIntegration.temperature), 0, 2).toFixed(2)) })}
                />
              </label>

              <label>
                最大输出 Token
                <input
                  type="number"
                  min={64}
                  max={32768}
                  value={modelIntegration.maxOutputTokens}
                  onChange={(event) => patchModelIntegration({ maxOutputTokens: Math.round(clampNumber(numericOrFallback(event.target.value, modelIntegration.maxOutputTokens), 64, 32768)) })}
                />
              </label>

              <label>
                超时（毫秒）
                <input
                  type="number"
                  min={3000}
                  max={180000}
                  step={1000}
                  value={modelIntegration.timeoutMs}
                  onChange={(event) => patchModelIntegration({ timeoutMs: Math.round(clampNumber(numericOrFallback(event.target.value, modelIntegration.timeoutMs), 3000, 180000)) })}
                />
              </label>

              <label className="checkbox-row">
                <input type="checkbox" checked={modelIntegration.includeSessionContext} onChange={(event) => patchModelIntegration({ includeSessionContext: event.target.checked })} />
                <span>调试时把当前会话整理结果一起送进模型</span>
              </label>

              <label className="checkbox-row">
                <input type="checkbox" checked={modelIntegration.includeImages} onChange={(event) => patchModelIntegration({ includeImages: event.target.checked })} />
                <span>调试时一并发送图片素材（更真实，但请求会更大）</span>
              </label>

              <label className="checkbox-row full-span">
                <input type="checkbox" checked={modelIntegration.saveApiKey} onChange={(event) => patchModelIntegration({ saveApiKey: event.target.checked })} />
                <span>把 API Key 持久化到本地 app-settings.json（明文保存，仅适合你自己的电脑）</span>
              </label>

              <label className="full-span">
                System Prompt 前缀
                <textarea rows={4} value={modelIntegration.systemPromptPrefix} onChange={(event) => patchModelIntegration({ systemPromptPrefix: event.target.value })} />
              </label>

              <label className="full-span">
                调试附加说明
                <textarea rows={4} value={modelIntegration.debugPrompt} onChange={(event) => patchModelIntegration({ debugPrompt: event.target.value })} />
              </label>

              <label className="full-span">
                附加请求头 JSON
                <textarea rows={5} value={modelIntegration.extraHeadersJson} onChange={(event) => patchModelIntegration({ extraHeadersJson: event.target.value })} placeholder='例如 {"X-Debug": "1"}' />
              </label>

              <label className="full-span">
                附加 Body JSON
                <textarea rows={6} value={modelIntegration.extraBodyJson} onChange={(event) => patchModelIntegration({ extraBodyJson: event.target.value })} placeholder='例如 {"stream": false}' />
              </label>
            </div>

            <div className="detail-grid">
              <article className="detail-card">
                <h3>当前接口说明</h3>
                <p>{providerMeta.label}</p>
                <p className="muted-text">{providerMeta.desc}</p>
              </article>
              <article className="detail-card">
                <h3>当前生效端点</h3>
                <p className="mono-inline">{debugRequest.endpoint || '尚未生成'}</p>
                <p className="muted-text">支持在 Request Path 里使用 {'{model}'} 和 {'{apiKey}'} 模板占位符。</p>
              </article>
            </div>

            <div className="inline-actions top-gap">
              <button type="button" onClick={() => patchModelIntegration((current) => withProviderPreset(current.provider, current))}>
                恢复当前风格预设
              </button>
              <button type="button" className="ghost-button" onClick={() => patchModelIntegration({ apiKey: '', saveApiKey: false })}>
                清空本地凭证设置
              </button>
              <button type="button" className="ghost-button" onClick={() => setView('workspace')}>
                回到工作台调试
              </button>
            </div>
          </section>

          <section className="card section-card">
            <div className="section-head">
              <div>
                <h2>当前能力边界</h2>
                <p>现在已经具备“Prompt 编排 + 模型接口接入 + 请求调试”，但还不是全自动执行 Agent。</p>
              </div>
            </div>

            <div className="bullet-columns">
              <div>
                <h3>当前已做</h3>
                <ul>
                  <li>目录树导入与关键文件抽取</li>
                  <li>剪贴板文本读取与粘贴区</li>
                  <li>图片素材导入与压缩保存</li>
                  <li>通用 Prompt / 多模态 JSON / 执行清单三种输出</li>
                  <li>OpenAI-compatible / Anthropic / Gemini 风格接口预设</li>
                  <li>请求预览、cURL 预览、真实联通调试</li>
                </ul>
              </div>
              <div>
                <h3>当前未做</h3>
                <ul>
                  <li>自动写回真实项目文件</li>
                  <li>执行 Shell / 测试命令并回填结果</li>
                  <li>云同步、账户体系、协作权限</li>
                  <li>向量检索、长时记忆、自动观察目录变化</li>
                  <li>真正的多步骤工作流编排引擎</li>
                </ul>
              </div>
            </div>
          </section>
        </main>
      ) : null}

      {view === 'roadmap' ? (
        <main className="roadmap-layout">
          <section className="card section-card">
            <div className="section-head">
              <div>
                <h2>项目思路升级</h2>
                <p>从“记录灵感”升级成“创作上下文编排 + 模型 Adapter + Agent 入口”。</p>
              </div>
            </div>

            <div className="roadmap-grid">
              <article className="roadmap-card">
                <h3>阶段 1：Context Capture</h3>
                <p>把目录结构、关键文件、截图、剪贴板、手动说明统一采集，形成一个可保存的会话。</p>
              </article>
              <article className="roadmap-card">
                <h3>阶段 2：Context Normalization</h3>
                <p>增加忽略规则、文件优先级、图片压缩、上下文摘要，把“杂乱素材”变成“模型可消费格式”。</p>
              </article>
              <article className="roadmap-card">
                <h3>阶段 3：Adapter Layer</h3>
                <p>现在已经具备第一版模型接入层：用户可选择接口风格，预览请求，调试 OpenAI-compatible / Anthropic / Gemini 风格接口。</p>
              </article>
              <article className="roadmap-card">
                <h3>阶段 4：Action Layer</h3>
                <p>下一步再接真实命令执行、Patch 预览、文件写回、验证日志，形成真正闭环的 Agent。</p>
              </article>
            </div>
          </section>

          <section className="card section-card">
            <div className="section-head">
              <div>
                <h2>我建议你把这个产品怎么讲清楚</h2>
                <p>一句话定位：把创作者零散的上下文，整理成 AI 能立即接手并可直接调试的工作包。</p>
              </div>
            </div>

            <div className="bullet-columns">
              <div>
                <h3>用户价值</h3>
                <ul>
                  <li>减少“我该怎么把背景讲给 AI”这件事的心智负担</li>
                  <li>把代码仓库、脑内想法、截图、灵感、需求一起打包</li>
                  <li>形成可复用的 Prompt 模板、模型配置与会话历史</li>
                </ul>
              </div>
              <div>
                <h3>未来最值得做的扩展</h3>
                <ul>
                  <li>结果历史：保存每次真实模型返回和调试日志</li>
                  <li>Patch Runner：读取模型返回的文件修改并落地</li>
                  <li>Session Memory：记录每次生成结果和验证结论</li>
                  <li>Workspace Watcher：监听目录变化自动更新上下文</li>
                </ul>
              </div>
            </div>
          </section>
        </main>
      ) : null}
    </div>
  );
}

export default App;
