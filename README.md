# 创作上下文编排台 · Creator Context Studio

一个基于 **Tauri + React + TypeScript + Rust** 的桌面应用，用来把创作者零散的上下文整理成可以直接喂给 AI 的工作包，并且允许用户**自主接入大模型接口**、预览请求、发起联通调试。

它现在的定位不再是“记录一个点子”，而是：

> 把创作者零散的上下文，整理成 AI 能立即接手并可直接调试的工作包。

---

## 这版新增了什么

当前版本是 **v0.4.0**，相对前一版，新增了最关键的一层：**模型 Adapter / 接口接入层**。

现在除了生成 Prompt 之外，还可以：

- 自主选择接口风格：
  - OpenAI-compatible / Chat Completions
  - Anthropic Messages
  - Gemini GenerateContent
- 自定义：
  - Base URL
  - Request Path
  - 模型 ID
  - API Key
  - Temperature / 最大输出 Token / 超时
  - 附加请求头 JSON
  - 附加 Body JSON
- 在应用内直接完成：
  - 脱敏后的请求 JSON 预览
  - cURL 预览
  - 一次真实的调试请求
  - 原始响应查看与文本提取

这意味着它已经从“纯 Prompt 工具”升级成了一个 **本地可调试的模型接入工作台**。

---

## 项目要解决的问题

大多数创作者在使用 AI 时，真正困难的地方不是“问一句话”，而是：

- 我怎么把当前项目讲清楚？
- 我怎么把仓库结构、截图、灵感和零散说明一起塞给模型？
- 我怎么让模型一上来就知道该从哪些文件看起？
- 我怎么验证我的模型接口到底通没通、格式对不对？

这个项目就是在解决 **“上下文组织成本 + 模型接入调试成本”**。

---

## 当前版本已经实现

### 1) 本地会话工作台

- 多会话管理
- 每个会话保存标题、目标、输出偏好与补充说明
- 本地 JSON 自动持久化

### 2) 项目目录导入

- 选择项目根目录
- 自动生成目录树
- 自动忽略噪音目录：`node_modules`、`.git`、`dist`、`build`、`target` 等
- 自动抽取关键文本文件片段
- 可配置“最大文件片段数”和“单文件最大字符数”

### 3) 剪贴板与多模态输入

- 读取系统剪贴板文本
- 在粘贴区直接粘贴文本或图片
- 手动导入截图、参考图、草图等图片
- 对图片做压缩后保存，便于后续生成多模态消息

### 4) Prompt 生成

输出三种形态：

1. **通用 Prompt**
2. **多模态 JSON**
3. **集成式 Agent 执行清单**

### 5) 模型接入与调试

- 提供用户可自主配置的大模型接口层
- 内置三种接口风格预设：
  - OpenAI-compatible / Chat Completions
  - Anthropic Messages
  - Gemini GenerateContent
- 支持请求预览与 cURL 预览
- 支持直接发起真实调试请求
- 支持查看原始响应与提取出的模型文本

---

## 项目结构

```text
creator-context-studio/
├── src/
│   ├── App.tsx
│   ├── main.tsx
│   ├── styles.css
│   ├── types.ts
│   └── lib/
│       ├── api.ts          # Tauri / 浏览器双持久化适配 + 调试请求桥接
│       ├── context.ts      # 目录分析、图片压缩、素材整理
│       ├── llm.ts          # 模型 Adapter、请求预览、响应提取
│       └── prompt.ts       # Prompt / JSON / 执行清单生成器
├── src-tauri/
│   ├── Cargo.toml
│   ├── build.rs
│   ├── tauri.conf.json
│   ├── capabilities/
│   ├── icons/
│   └── src/main.rs         # 本地 JSON 存储 + HTTP 调试代理
├── tests/
│   └── smoke.test.mjs
├── docs/
│   └── PRODUCT-THINKING.md
└── .github/
    └── workflows/
        └── windows-release.yml
```

---

## 本地开发

安装依赖：

```bash
npm install
```

前端开发：

```bash
npm run dev
```

桌面联调：

```bash
npm run tauri:dev
```

前端构建：

```bash
npm run build
```

桌面构建：

```bash
npm run tauri:build
```

测试与检查：

```bash
npm test
npm run lint
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## 如何接入大模型并调试

### 1. 打开“设置”页，配置模型接入

你需要填写：

- 接口风格
- Base URL
- Request Path
- 模型 ID
- API Key（如果你的服务需要）
- Temperature / 最大输出 Token / 超时

如果你的目标接口需要额外字段，也可以填写：

- 附加请求头 JSON
- 附加 Body JSON

### 2. 回到“工作台”，准备上下文

你可以导入：

- 项目目录
- 剪贴板文本
- 图片素材
- 手动输入的目标与限制条件

### 3. 在“模型接入与调试”区直接测试

你可以看到：

- **请求预览（脱敏）**
- **cURL 预览**
- **最近一次调试响应**

点击“发起调试请求”后，应用会：

1. 把当前会话整理成可发送内容
2. 根据接口风格生成目标请求体
3. 在桌面版里通过 Rust 后端代发请求
4. 返回原始响应并尝试提取模型文本

### 4. 关于 API Key 保存策略

默认建议：

- 只在当前运行时输入 API Key
- 不勾选“持久化到本地”

如果你勾选了“把 API Key 持久化到本地 app-settings.json”，那它会被**明文保存在本机配置文件**中。这个选项只适合你自己的开发机，不适合共享电脑。

### 5. 关于浏览器版与桌面版的区别

- **桌面版**：推荐。调试请求通过 Rust 后端代理发送，更适合联通测试。
- **浏览器版**：可用于界面开发，但真实调试请求可能被目标服务的 CORS 策略阻止。

---

## Windows 本地编译与运行

### 1. 安装基础环境

建议先准备：

- Node.js 20+（当前 workflow 使用 Node 22）
- Rust stable（通过 `rustup` 安装）
- Git

### 2. 安装 Windows 侧 Tauri 必需依赖

需要安装：

- **Microsoft C++ Build Tools**
  - 安装时勾选 **Desktop development with C++**
- **Microsoft Edge WebView2 Runtime**
  - Windows 10 1803 及以上通常已内置
  - 如果缺失，请手动安装 Evergreen Runtime

### 3. 拉取项目并安装依赖

```bash
git clone <your-repo-url>
cd creator-context-studio
npm install
```

### 4. 运行桌面开发模式

```bash
npm run tauri:dev
```

这会同时启动：

- Vite 开发服务器
- Tauri 桌面窗口

### 5. 构建 Windows 安装包

```bash
npm run tauri:build
```

当前仓库默认构建 **NSIS 安装包**。

多数情况下，产物会在如下目录找到：

```text
src-tauri/target/release/bundle/nsis/
```

你通常会看到类似：

```text
Creator Context Studio_0.4.0_x64-setup.exe
```

### 6. 在 Windows 上运行已构建应用

有两种方式：

1. **开发运行**：
   - 执行 `npm run tauri:dev`
2. **安装后运行**：
   - 双击 `*-setup.exe`
   - 完成安装后，从开始菜单或桌面快捷方式打开应用

### 7. 常见问题

#### 打不开或构建失败

优先检查：

- 是否安装了 C++ Build Tools
- 是否安装了 WebView2 Runtime
- 是否使用了 Rust stable
- `npm install` 是否完成

#### 模型调试请求在浏览器版失败

这是正常现象，通常是目标接口的跨域限制。请在 **Tauri 桌面版** 中测试。

---

## 部署与发布

这一节会同时覆盖：

- 本地打包
- GitHub Actions 自动发布
- GitHub Release 发布

### A. 本地部署（你自己打包）

适合你自己在 Windows 机器上直接产出安装包。

流程：

```bash
npm install
npm test
npm run lint
npm run tauri:build
```

然后把 `src-tauri/target/release/bundle/nsis/` 下的安装包分发给用户即可。

### B. GitHub Actions 自动发布（推荐）

仓库已经带好工作流：

```text
.github/workflows/windows-release.yml
```

这个工作流会：

1. 在 `windows-latest` 上运行
2. 安装 Node + Rust
3. 执行 `npm ci`
4. 跑 `npm test`
5. 跑 `npm run lint`
6. 通过 `tauri-apps/tauri-action@v0` 构建 Windows 安装包
7. 把产物上传到 GitHub Release

### C. 你在 GitHub 上该怎么发布

#### 第一步：把代码推到 GitHub

```bash
git init
git remote add origin <your-repo-url>
git add .
git commit -m "feat: release v0.4.0"
git push -u origin main
```

#### 第二步：确认 Actions 权限

进入：

- GitHub 仓库
- `Settings`
- `Actions`
- `General`
- `Workflow permissions`

把 `GITHUB_TOKEN` 权限切到：

- **Read and write permissions**

否则 workflow 可能能构建，但没有权限创建或更新 Release。

#### 第三步：版本号保持一致

每次发版前，建议同时检查这几个文件里的版本：

- `package.json`
- `src-tauri/Cargo.toml`
- `src-tauri/tauri.conf.json`

当前版本已经统一为：

```text
0.4.0
```

#### 第四步：创建 tag 并推送

```bash
git tag v0.4.0
git push origin v0.4.0
```

推送 `v*` tag 后，会自动触发：

```text
publish-windows
```

#### 第五步：等待 Actions 构建完成

构建完成后，workflow 会创建一个 **Draft Release**，并把 Windows 安装包作为 Release 附件上传。

#### 第六步：在 GitHub Releases 页面发布

到仓库的 `Releases` 页面，你会看到自动生成的草稿版本。检查无误后点击 **Publish release**。

---

## 也可以手动在 GitHub 创建 Release

如果你暂时不想走 Actions，也可以手动创建 GitHub Release。

### 方案 1：网页操作

1. 打开仓库主页
2. 点右侧或顶部的 **Releases**
3. 点 **Draft a new release**
4. 选择已有 tag，或新建 `v0.4.0`
5. 填标题和发布说明
6. 手动上传本地构建好的 `*.exe`
7. 点击 **Publish release**

### 方案 2：GitHub CLI

```bash
gh release create v0.4.0 \
  --title "Creator Context Studio v0.4.0" \
  --notes "First public Windows build with model adapter and debug console." \
  src-tauri/target/release/bundle/nsis/*.exe
```

---

## GitHub 发布建议

如果你准备把这个项目长期维护下去，建议继续补这几项：

### 1) Windows 代码签名

对外分发时最好补签名，否则下载后的安装包更容易触发系统安全提示。

### 2) 自动更新

如果后续需要桌面端自动更新，可以再接 Tauri updater。

### 3) Release Notes 规范

建议每次发布至少写清楚：

- 新增功能
- 破坏性变更
- 已知问题
- 升级建议

### 4) Debug / Release 区分

可以约定：

- `main`：开发分支
- `release/*`：预发布整理
- `v*` tag：正式触发 Release

---

