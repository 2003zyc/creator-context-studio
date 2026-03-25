import type { AppSettings, ModelTarget, PromptSession } from '../types';

const modelTargetLabel: Record<ModelTarget, string> = {
  universal: '通用大模型',
  codex: 'Codex / 工程 Agent',
  claude: 'Claude / 长上下文协作',
  gemini: 'Gemini / 多模态整理'
};

const outputToneLabel = {
  precise: '精确克制',
  action: '偏执行导向'
} as const;

function formatTimestamp(settings: AppSettings) {
  return settings.includeTimestamp ? new Date().toLocaleString() : '未输出时间戳';
}

function safeBlock(value: string, fallback: string) {
  return value.trim() || fallback;
}

function buildTargetInstruction(target: ModelTarget) {
  switch (target) {
    case 'codex':
      return [
        '你需要优先从代码与目录结构中确认真实现状，再给出最小可执行实现。',
        '回答必须包含：需要修改/新增的文件、命令、验证方式、风险。'
      ].join('\n');
    case 'claude':
      return [
        '你需要先做上下文归纳，再给出分层方案与关键假设。',
        '回答必须体现：问题理解、方案拆解、未知项、下一步。'
      ].join('\n');
    case 'gemini':
      return [
        '你需要把文本、目录结构和视觉素材一起纳入理解。',
        '回答必须明确说明哪些判断来自图片，哪些来自文本与代码。'
      ].join('\n');
    default:
      return [
        '你需要把目录、片段、剪贴板文本和补充说明统一整理成可执行方案。',
        '如果信息不全，先列假设，再继续给最小闭环。'
      ].join('\n');
  }
}

function buildSnippetSection(session: PromptSession) {
  const snippets = session.folderSnapshot?.snippets ?? [];
  if (snippets.length === 0) {
    return '暂无关键文件片段。';
  }

  return snippets
    .map((snippet) => {
      const tail = snippet.truncated ? `\n> 注：此片段已截断，原始长度 ${snippet.charCount} 字符。` : '';
      return `### ${snippet.path}\n\n\`\`\`${snippet.language}\n${snippet.content}\n\`\`\`${tail}`;
    })
    .join('\n\n');
}

function buildImageManifest(session: PromptSession) {
  if (session.clipboardImages.length === 0) {
    return '暂无图片素材。';
  }

  return session.clipboardImages
    .map(
      (image, index) =>
        `${index + 1}. ${image.name} · ${image.mimeType} · ${image.width}x${image.height} · ${Math.round(image.size / 1024)} KB`
    )
    .join('\n');
}

function buildFolderSummary(session: PromptSession, settings: AppSettings) {
  const snapshot = session.folderSnapshot;
  if (!snapshot) {
    return '尚未导入项目目录。';
  }

  const parts = [
    `根目录：${snapshot.rootName}`,
    `总文件数：${snapshot.fileCount}`,
    `纳入结构分析：${snapshot.includedFileCount}`,
    `自动忽略：${snapshot.ignoredCount}`,
    `抓取时间：${new Date(snapshot.capturedAt).toLocaleString()}`
  ];

  if (!settings.includeFileTree) {
    return `${parts.join('｜')}\n\n（当前设置未把目录树正文直接写入 Prompt）`;
  }

  return `${parts.join('｜')}\n\n\`\`\`text\n${snapshot.tree}\n\`\`\``;
}

function buildSystemPrompt(session: PromptSession, settings: AppSettings) {
  return [
    '你是一个“创作上下文编排 Agent”。',
    '你的职责是先吸收项目结构、关键文件片段、剪贴板内容、参考图与手动补充，再输出一个可以直接执行的方案。',
    buildTargetInstruction(session.modelTarget),
    '输出格式要求：',
    '1. 先给出你对当前上下文的理解；',
    '2. 再给最小可执行方案；',
    '3. 指出需要新增/修改的文件或产物；',
    '4. 给验证方式、风险与待确认项。',
    `输出风格：${outputToneLabel[session.outputTone]}。`,
    `操作者：${safeBlock(settings.operatorName, '未填写')}。`,
    `生成时间：${formatTimestamp(settings)}。`
  ].join('\n');
}

export function buildReadinessTips(session: PromptSession) {
  const tips: string[] = [];

  if (!session.goal.trim()) {
    tips.push('建议先补充“本次想让 AI 帮你完成什么”。');
  }

  if (!session.folderSnapshot && !session.manualText.trim()) {
    tips.push('还没有导入项目目录，也没有补充正文，AI 很难建立上下文。');
  }

  if (!session.clipboardText.trim() && session.clipboardImages.length === 0 && !session.additionalNotes.trim()) {
    tips.push('可以再粘贴剪贴板文本、截图或补充限制条件，让提示词更稳。');
  }

  if (!session.outputRequirement.trim()) {
    tips.push('建议填写期望输出，比如“给方案 / 改代码 / 写文案 / 拆任务”。');
  }

  if (tips.length === 0) {
    tips.push('上下文已经够用了，可以直接复制 Prompt 去喂模型。');
  }

  return tips;
}

export function buildUniversalPrompt(session: PromptSession, settings: AppSettings) {
  return [
    '# 角色设定',
    buildSystemPrompt(session, settings),
    '',
    '# 会话元信息',
    `- 会话标题：${safeBlock(session.title, '未命名会话')}`,
    `- 目标模型：${modelTargetLabel[session.modelTarget]}`,
    `- 输出风格：${outputToneLabel[session.outputTone]}`,
    '',
    '# 本次目标',
    safeBlock(session.goal, '请先基于现有上下文判断用户真正要解决的问题，并自行抽象目标。'),
    '',
    '# 期望输出',
    safeBlock(session.outputRequirement, '请输出：理解摘要、最小闭环方案、需要修改的文件/步骤、验证方法、风险与下一步。'),
    '',
    '# 创作者补充正文',
    safeBlock(session.manualText, '暂无手动补充。'),
    '',
    '# 项目结构',
    buildFolderSummary(session, settings),
    '',
    '# 关键文件片段',
    buildSnippetSection(session),
    '',
    '# 剪贴板文本',
    safeBlock(session.clipboardText, '暂无剪贴板文本。'),
    '',
    '# 多模态素材清单',
    buildImageManifest(session),
    '',
    '# 额外说明',
    safeBlock(session.additionalNotes, '暂无额外说明。'),
    '',
    '# 回答时请遵守',
    '1. 不要无视项目现有结构。',
    '2. 如果发现关键信息不足，先写出假设。',
    '3. 优先给最小可执行结果，而不是空泛建议。',
    '4. 如果是工程类任务，请列出修改文件与验证命令。'
  ].join('\n');
}

export function buildStructuredPayload(session: PromptSession, settings: AppSettings) {
  const snapshot = session.folderSnapshot;
  const payload = {
    template: 'creator-context-studio/v1',
    meta: {
      title: safeBlock(session.title, '未命名会话'),
      targetModel: session.modelTarget,
      targetModelLabel: modelTargetLabel[session.modelTarget],
      outputTone: session.outputTone,
      operatorName: safeBlock(settings.operatorName, '未填写'),
      generatedAt: settings.includeTimestamp ? new Date().toISOString() : null,
      imageCount: session.clipboardImages.length,
      snippetCount: snapshot?.snippets.length ?? 0
    },
    system: buildSystemPrompt(session, settings),
    user: [
      {
        type: 'text',
        label: 'goal',
        text: safeBlock(session.goal, '请先根据上下文总结本次目标。')
      },
      {
        type: 'text',
        label: 'output_requirement',
        text: safeBlock(
          session.outputRequirement,
          '输出：理解摘要、方案、修改清单、验证方法、风险和下一步。'
        )
      },
      {
        type: 'text',
        label: 'manual_text',
        text: safeBlock(session.manualText, '暂无手动补充。')
      },
      {
        type: 'text',
        label: 'clipboard_text',
        text: safeBlock(session.clipboardText, '暂无剪贴板文本。')
      },
      {
        type: 'text',
        label: 'additional_notes',
        text: safeBlock(session.additionalNotes, '暂无额外说明。')
      },
      ...(snapshot
        ? [
            {
              type: 'text',
              label: 'project_summary',
              text: `root=${snapshot.rootName}; files=${snapshot.fileCount}; included=${snapshot.includedFileCount}; ignored=${snapshot.ignoredCount}`
            },
            ...(settings.includeFileTree
              ? [
                  {
                    type: 'text',
                    label: 'project_tree',
                    text: snapshot.tree
                  }
                ]
              : []),
            ...snapshot.snippets.map((snippet) => ({
              type: 'text' as const,
              label: 'file_snippet',
              path: snippet.path,
              language: snippet.language,
              text: snippet.content,
              truncated: snippet.truncated,
              charCount: snippet.charCount
            }))
          ]
        : []),
      ...session.clipboardImages.map((image) => ({
        type: 'image' as const,
        label: 'clipboard_image',
        name: image.name,
        mimeType: image.mimeType,
        width: image.width,
        height: image.height,
        dataUrl: image.dataUrl
      }))
    ]
  };

  return JSON.stringify(payload, null, 2);
}

export function buildExecutionChecklist(session: PromptSession, settings: AppSettings) {
  const preferredEntries = session.folderSnapshot?.snippets.slice(0, 3).map((snippet) => snippet.path) ?? [];
  const preferredFiles = preferredEntries.length > 0 ? preferredEntries.join('、') : '暂无已抽取关键文件';
  const imageSummary =
    session.clipboardImages.length > 0
      ? `已附带 ${session.clipboardImages.length} 张图片，回答时请明确哪些判断来自图片。`
      : '没有图片素材，可优先依赖代码、目录和文本上下文。';

  return [
    '# 集成式 Agent 执行清单',
    '',
    '## 1. Context Ingestion',
    '- 读取目录结构与关键文件片段。',
    '- 合并剪贴板文本、图片和手动输入。',
    `- 当前优先入口：${preferredFiles}。`,
    '',
    '## 2. Diagnose',
    '- 用一句话总结本次目标。',
    '- 列出现有资产、缺口、约束与假设。',
    '',
    '## 3. Plan',
    '- 给最小闭环方案。',
    '- 把方案拆成可以验证的步骤或文件修改。',
    '',
    '## 4. Execute',
    '- 需要改代码时，先列文件，再给变更点。',
    '- 需要生成内容时，先定结构，再填正文。',
    '',
    '## 5. Verify',
    '- 给运行、测试或验收方式。',
    '- 明确哪些结果可以立即验证。',
    '',
    '## 6. Memory',
    '- 记录风险、剩余问题和下一次打开会话时的起点。',
    '',
    '## 当前会话提醒',
    `- 操作者：${safeBlock(settings.operatorName, '未填写')}`,
    `- 目标模型：${modelTargetLabel[session.modelTarget]}`,
    `- 输出风格：${outputToneLabel[session.outputTone]}`,
    `- ${imageSummary}`
  ].join('\n');
}
