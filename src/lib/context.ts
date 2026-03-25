import type { AppSettings, ClipboardImage, FolderSnapshot, TextSnippet } from '../types';

type FileWithRelativePath = File & {
  webkitRelativePath?: string;
};

const TEXT_EXTENSIONS = new Set([
  '.c',
  '.cc',
  '.cpp',
  '.css',
  '.csv',
  '.env',
  '.go',
  '.graphql',
  '.h',
  '.hpp',
  '.html',
  '.ini',
  '.java',
  '.js',
  '.json',
  '.kt',
  '.md',
  '.mjs',
  '.php',
  '.ps1',
  '.py',
  '.rb',
  '.rs',
  '.sh',
  '.sql',
  '.svg',
  '.swift',
  '.toml',
  '.tsx',
  '.ts',
  '.txt',
  '.vue',
  '.xml',
  '.yaml',
  '.yml'
]);

const IGNORE_SEGMENTS = new Set([
  '.git',
  '.hg',
  '.idea',
  '.next',
  '.nuxt',
  '.openclaw',
  '.svn',
  '.turbo',
  '.vscode',
  '__pycache__',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'target',
  'tmp'
]);

const MAX_TEXT_FILE_BYTES = 240_000;
const MAX_TREE_ENTRIES = 320;

function createId(prefix: string) {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function getPathSegments(relativePath: string) {
  return relativePath.split('/').filter(Boolean);
}

function getRelativePath(file: FileWithRelativePath) {
  return file.webkitRelativePath && file.webkitRelativePath.trim() ? file.webkitRelativePath : file.name;
}

function getRootName(paths: string[]) {
  const firstPath = paths[0] ?? '';
  const firstSegment = getPathSegments(firstPath)[0];
  return firstSegment || 'workspace';
}

function isIgnoredPath(relativePath: string) {
  return getPathSegments(relativePath).some((segment) => IGNORE_SEGMENTS.has(segment));
}

function getExtension(relativePath: string) {
  const lastDotIndex = relativePath.lastIndexOf('.');
  return lastDotIndex >= 0 ? relativePath.slice(lastDotIndex).toLowerCase() : '';
}

function isTextLike(relativePath: string) {
  return TEXT_EXTENSIONS.has(getExtension(relativePath));
}

function truncateText(value: string, limit: number) {
  if (value.length <= limit) {
    return {
      content: value,
      truncated: false,
      charCount: value.length
    };
  }

  const sliceHead = Math.round(limit * 0.75);
  const sliceTail = Math.max(80, limit - sliceHead - 40);
  const content = `${value.slice(0, sliceHead)}\n\n/* … 已截断 ${value.length - limit} 个字符 … */\n\n${value.slice(-sliceTail)}`;

  return {
    content,
    truncated: true,
    charCount: value.length
  };
}

export function inferLanguage(relativePath: string) {
  const extension = getExtension(relativePath);
  const mapping: Record<string, string> = {
    '.c': 'c',
    '.cc': 'cpp',
    '.cpp': 'cpp',
    '.css': 'css',
    '.csv': 'csv',
    '.env': 'bash',
    '.go': 'go',
    '.graphql': 'graphql',
    '.h': 'c',
    '.hpp': 'cpp',
    '.html': 'html',
    '.ini': 'ini',
    '.java': 'java',
    '.js': 'javascript',
    '.json': 'json',
    '.kt': 'kotlin',
    '.md': 'markdown',
    '.mjs': 'javascript',
    '.php': 'php',
    '.ps1': 'powershell',
    '.py': 'python',
    '.rb': 'ruby',
    '.rs': 'rust',
    '.sh': 'bash',
    '.sql': 'sql',
    '.svg': 'xml',
    '.swift': 'swift',
    '.toml': 'toml',
    '.ts': 'typescript',
    '.tsx': 'tsx',
    '.txt': 'text',
    '.vue': 'vue',
    '.xml': 'xml',
    '.yaml': 'yaml',
    '.yml': 'yaml'
  };

  return mapping[extension] ?? 'text';
}

function scorePath(relativePath: string) {
  const normalized = relativePath.toLowerCase();
  let score = 0;

  if (normalized.endsWith('readme.md')) score += 80;
  if (normalized.endsWith('package.json')) score += 60;
  if (normalized.endsWith('cargo.toml')) score += 60;
  if (normalized.endsWith('tauri.conf.json')) score += 60;
  if (normalized.includes('/src/')) score += 50;
  if (normalized.includes('/app/')) score += 35;
  if (normalized.includes('/components/')) score += 30;
  if (normalized.includes('/lib/')) score += 25;
  if (normalized.includes('/docs/')) score += 18;
  if (normalized.includes('/tests/')) score += 18;
  if (normalized.endsWith('.md')) score += 10;
  if (normalized.endsWith('.json')) score += 8;
  if (normalized.endsWith('.ts') || normalized.endsWith('.tsx')) score += 16;
  if (normalized.endsWith('.rs')) score += 16;

  return score;
}

type TreeNode = {
  files: string[];
  directories: Map<string, TreeNode>;
};

function createTreeNode(): TreeNode {
  return {
    files: [],
    directories: new Map<string, TreeNode>()
  };
}

function buildTree(paths: string[], rootName: string) {
  const root = createTreeNode();
  const normalizedPaths = paths.slice(0, MAX_TREE_ENTRIES);

  for (const path of normalizedPaths) {
    const segments = getPathSegments(path);
    const withoutRoot = segments[0] === rootName ? segments.slice(1) : segments;
    let cursor = root;

    withoutRoot.forEach((segment, index) => {
      const isLast = index === withoutRoot.length - 1;
      if (isLast) {
        cursor.files.push(segment);
        return;
      }

      if (!cursor.directories.has(segment)) {
        cursor.directories.set(segment, createTreeNode());
      }

      cursor = cursor.directories.get(segment)!;
    });
  }

  const lines: string[] = [`${rootName}/`];

  function walk(node: TreeNode, prefix: string) {
    const directories = Array.from(node.directories.entries()).sort(([left], [right]) => left.localeCompare(right));
    const files = [...node.files].sort((left, right) => left.localeCompare(right));
    const entries = [
      ...directories.map(([name, child]) => ({ type: 'directory' as const, name, child })),
      ...files.map((name) => ({ type: 'file' as const, name }))
    ];

    entries.forEach((entry, index) => {
      const isLast = index === entries.length - 1;
      const connector = isLast ? '└── ' : '├── ';
      lines.push(`${prefix}${connector}${entry.name}${entry.type === 'directory' ? '/' : ''}`);

      if (entry.type === 'directory') {
        walk(entry.child, `${prefix}${isLast ? '    ' : '│   '}`);
      }
    });
  }

  walk(root, '');

  if (paths.length > MAX_TREE_ENTRIES) {
    lines.push(`└── … 另外还有 ${paths.length - MAX_TREE_ENTRIES} 个文件未展开`);
  }

  return lines.join('\n');
}

async function buildTextSnippet(file: FileWithRelativePath, relativePath: string, settings: AppSettings): Promise<TextSnippet> {
  const rawText = await file.text();
  const normalizedText = rawText.replace(/\r\n/g, '\n');
  const truncated = truncateText(normalizedText, settings.snippetCharLimit);

  return {
    id: createId('snippet'),
    path: relativePath,
    language: inferLanguage(relativePath),
    content: truncated.content,
    truncated: truncated.truncated,
    charCount: truncated.charCount
  };
}

export async function createFolderSnapshot(source: FileList | File[], settings: AppSettings): Promise<FolderSnapshot | null> {
  const files = Array.from(source as ArrayLike<FileWithRelativePath>);
  if (files.length === 0) {
    return null;
  }

  const allPaths = files.map((file) => getRelativePath(file)).filter(Boolean).sort((left, right) => left.localeCompare(right));
  const rootName = getRootName(allPaths);
  const keptFiles: Array<{ file: FileWithRelativePath; relativePath: string }> = [];
  const ignoredExamples: string[] = [];

  for (const file of files) {
    const relativePath = getRelativePath(file);
    if (!relativePath) {
      continue;
    }

    if (isIgnoredPath(relativePath)) {
      if (ignoredExamples.length < 10) {
        ignoredExamples.push(relativePath);
      }
      continue;
    }

    keptFiles.push({ file, relativePath });
  }

  const tree = buildTree(
    keptFiles.map((entry) => entry.relativePath).sort((left, right) => left.localeCompare(right)),
    rootName
  );

  const snippetCandidates = keptFiles
    .filter(({ file, relativePath }) => isTextLike(relativePath) && file.size <= MAX_TEXT_FILE_BYTES)
    .sort((left, right) => {
      const scoreDelta = scorePath(right.relativePath) - scorePath(left.relativePath);
      if (scoreDelta !== 0) {
        return scoreDelta;
      }

      return left.relativePath.localeCompare(right.relativePath);
    })
    .slice(0, settings.maxSnippets);

  const snippets = await Promise.all(
    snippetCandidates.map(({ file, relativePath }) => buildTextSnippet(file, relativePath, settings))
  );

  return {
    rootName,
    fileCount: files.length,
    includedFileCount: keptFiles.length,
    ignoredCount: files.length - keptFiles.length,
    capturedAt: new Date().toISOString(),
    tree,
    snippets,
    ignoredExamples
  };
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function loadImage(dataUrl: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('解析图片失败'));
    image.src = dataUrl;
  });
}

function fitSize(width: number, height: number, maxEdge: number) {
  const longestEdge = Math.max(width, height);
  if (longestEdge <= maxEdge) {
    return { width, height };
  }

  const scale = maxEdge / longestEdge;
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale)
  };
}

function approximateDataUrlBytes(dataUrl: string) {
  const base64 = dataUrl.split(',')[1] ?? '';
  return Math.round((base64.length * 3) / 4);
}

export async function toClipboardImage(file: File, index = 0): Promise<ClipboardImage> {
  const originalDataUrl = await readFileAsDataUrl(file);
  const image = await loadImage(originalDataUrl);
  const target = fitSize(image.width, image.height, 1400);

  const canvas = document.createElement('canvas');
  canvas.width = target.width;
  canvas.height = target.height;
  const context = canvas.getContext('2d');

  if (!context) {
    throw new Error('无法创建图片处理上下文');
  }

  context.drawImage(image, 0, 0, target.width, target.height);
  const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const dataUrl = canvas.toDataURL(mimeType, mimeType === 'image/png' ? undefined : 0.88);
  const safeName = file.name?.trim() || `clipboard-image-${index + 1}.${mimeType === 'image/png' ? 'png' : 'jpg'}`;

  return {
    id: createId('image'),
    name: safeName,
    mimeType,
    dataUrl,
    width: target.width,
    height: target.height,
    size: approximateDataUrlBytes(dataUrl)
  };
}

export function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}
