import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

function read(filePath) {
  return fs.readFileSync(path.join(root, filePath), 'utf8');
}

test('package.json exposes desktop and release scripts', () => {
  const packageJson = JSON.parse(read('package.json'));
  assert.equal(packageJson.name, 'creator-context-studio');
  assert.equal(packageJson.version, '0.4.0');
  assert.equal(packageJson.scripts.dev, 'vite');
  assert.equal(packageJson.scripts.build, 'tsc && vite build');
  assert.equal(packageJson.scripts.test, 'node --test tests/smoke.test.mjs');
  assert.equal(packageJson.scripts['tauri:build'], 'tauri build');
});

test('frontend focuses on folder structure, clipboard, multimodal prompt generation and model debugging', () => {
  const appFile = read('src/App.tsx');
  const requiredTokens = [
    '导入项目文件夹',
    '读取剪贴板文本',
    '导入参考图片',
    '通用 Prompt',
    '多模态 JSON',
    '执行清单',
    '模型接入与调试',
    '发起调试请求',
    '复制 cURL 预览'
  ];

  for (const token of requiredTokens) {
    assert.equal(appFile.includes(token), true, `${token} should exist`);
  }
});

test('types define folder snapshots, clipboard images, model integration and debug transport', () => {
  const typeFile = read('src/types.ts');
  const requiredTokens = [
    'export type FolderSnapshot = {',
    'export type ClipboardImage = {',
    'export type PromptSession = {',
    'export type WorkspaceState = {',
    'export type ModelIntegrationSettings = {',
    'export type HttpDebugRequest = {',
    'modelIntegration:',
    'provider:'
  ];

  for (const token of requiredTokens) {
    assert.equal(typeFile.includes(token), true, `${token} should exist`);
  }
});

test('prompt builders and llm helpers generate prompt, payload, checklist and adapter requests', () => {
  const promptFile = read('src/lib/prompt.ts');
  const llmFile = read('src/lib/llm.ts');
  assert.equal(promptFile.includes('buildUniversalPrompt'), true);
  assert.equal(promptFile.includes('buildStructuredPayload'), true);
  assert.equal(promptFile.includes('buildExecutionChecklist'), true);
  assert.equal(promptFile.includes('creator-context-studio/v1'), true);
  assert.equal(llmFile.includes('buildModelDebugRequest'), true);
  assert.equal(llmFile.includes('OpenAI-compatible / Chat Completions'), true);
  assert.equal(llmFile.includes('Anthropic Messages'), true);
  assert.equal(llmFile.includes('Gemini GenerateContent'), true);
});

test('rust backend persists workspace state, app settings and debug proxy requests', () => {
  const rustFile = read('src-tauri/src/main.rs');
  const requiredCommands = [
    'fn load_workspace_state',
    'fn save_workspace_state',
    'fn load_app_settings',
    'fn save_app_settings',
    'async fn debug_http_request'
  ];

  for (const command of requiredCommands) {
    assert.equal(rustFile.includes(command), true, `${command} should exist`);
  }

  assert.equal(rustFile.includes('WORKSPACE_STATE_FILE'), true);
  assert.equal(rustFile.includes('sanitize_workspace_state'), true);
  assert.equal(rustFile.includes('sanitize_settings'), true);
  assert.equal(rustFile.includes('sanitize_model_integration'), true);
});

test('windows release workflow builds NSIS assets from version tags', () => {
  const workflow = read('.github/workflows/windows-release.yml');
  assert.equal(workflow.includes('windows-latest'), true);
  assert.equal(workflow.includes('tauri-apps/tauri-action@v0'), true);
  assert.equal(workflow.includes('npm ci'), true);
  assert.equal(workflow.includes('tagName: v__VERSION__'), true);
  assert.equal(workflow.includes('args: --bundles nsis'), true);
});

test('README describes model adapter debugging, Windows deployment and GitHub publishing', () => {
  const readme = read('README.md');
  const requiredTokens = [
    '创作上下文编排台',
    '多模态 JSON',
    '模型接入与调试',
    'Windows 本地编译与运行',
    'GitHub Actions 自动发布',
    'GitHub Release',
    '集成式 Agent'
  ];

  for (const token of requiredTokens) {
    assert.equal(readme.includes(token), true, `${token} should exist`);
  }
});
