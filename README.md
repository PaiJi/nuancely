# 知意 Nuancely

> 不止译字，更知真意。 / _Beyond words, capture the nuance._

基于 **WXT + Svelte 5 + Tailwind CSS v4 + TypeScript** 构建的 Chrome翻译扩展。

## 功能概览

- **划词悬浮翻译（Shadow DOM 隔离）**：选中网页文本后在光标旁出现「译」字触发按钮，点击即展开译文卡片；同时支持右键菜单「使用知意 (Nuancely) 翻译选中文本」。
- **网页双语对照（`Alt+T`）**：纯规则驱动引擎（0 条内置站点规则），默认使用全局语义 HTML 规则并自动同步公开规则源（默认兼容 [`fishjar/kiss-rules`](https://github.com/fishjar/kiss-rules) 的 `kiss-rules_v2.json` 及 Immersive 风格 JSON），结合 `IntersectionObserver` 视口懒翻译、`MutationObserver` 无限滚动追踪、多段落合并批处理与页内缓存。
- **上下文感知 Prompt**：自动附带当前网页标题与选中文本所在的段落上下文，让大模型输出更贴合语境的译文。
- **一体化 Popup 面板（多服务商 + 多协议）**：内置 **OpenAI、DeepSeek、Gemini、Anthropic、Magpie（`127.0.0.1:3425`）、Ollama** 独立配置档案，支持 `+ 自定义` 服务商及 **OpenAI 兼容 / Anthropic 原生 / Gemini 原生** 三种接口协议。切换服务商或协议均不会覆盖已填字段，支持一键「获取模型」，所有配置实时自动保存。
- **中英文 `_locales` 国际化**：`zh_CN`（默认）与 `en`。

## 目录结构

```text
nuancely/
├── wxt.config.ts                # WXT 与 MV3 Manifest 配置
├── public/
│   ├── _locales/                # zh_CN / en 多语言文案
│   └── icon/                    # 16/32/48/128 PNG 图标
└── src/
    ├── assets/app.css           # Tailwind CSS v4 入口
    ├── components/
    │   ├── BrandLogo.svelte         # 品牌矢量 Logo 组件
    │   └── SelectionPopover.svelte  # Shadow DOM 内独立样式的划词浮窗
    ├── entrypoints/
    │   ├── background.ts        # Service Worker（右键菜单、快捷键、API 代理）
    │   ├── content.ts           # 网页注入（划词监听、双语对照切换）
    │   └── popup/               # 扩展弹出面板（含内置设置视图）
    ├── lib/
    │   ├── domScanner.ts        # 纯规则驱动的 DOM 扫描与文本提取
    │   ├── messaging.ts         # 类型化消息封装
    │   ├── siteRules.ts         # 全局默认规则、URL 匹配与 KISS/Immersive 规则解析
    │   ├── storage.ts           # browser.storage.local 持久化
    │   ├── translator.ts        # Prompt 构造与多协议请求逻辑
    │   └── types.ts             # 类型定义与默认配置
    └── tests/
        ├── siteRules.test.ts    # 规则解析、匹配与语言过滤测试
        └── translator.test.ts   # Prompt 与多协议适配器测试
```

## 开发与构建

```bash
# 开发模式（热重载）
yarn dev

# 完整检查（Lint + 格式检查 + 类型检查 + 单元测试 + 生产构建）
yarn check

# 单独命令
yarn lint
yarn format
yarn format:check
yarn typecheck
yarn test
yarn build
yarn zip
```

## 在 Chrome 中加载

1. 运行 `yarn build` 生成 `dist/chrome-mv3`。
2. 打开 Chrome 访问 `chrome://extensions`，开启右上角**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择本项目的 `dist/chrome-mv3` 目录。
4. 点击扩展图标 → **设置**，选择内置服务商（OpenAI / DeepSeek / Gemini / Anthropic / Magpie / Ollama）或点 **+ 自定义**，填写对应参数（Magpie / Ollama 等本地服务支持免填密钥并一键获取模型列表）。

## 自动发布（GitHub Release & Chrome 应用商店）

推送版本标签即可触发 [.github/workflows/release.yml](./.github/workflows/release.yml)：

1. 更新 `package.json` 中的 `"version"` 字段并提交。
2. 打标签并推送：`git tag v0.1.1 && git push origin main --tags`。

流水线会自动校验标签与 `package.json` 版本一致、运行 `yarn check`、打包 `dist/nuancely-<version>-chrome.zip`、创建 GitHub Release 并挂载 ZIP 产物。若仓库配置了以下 **GitHub Actions Secrets**（Chrome Web Store API v2），还会自动上传并提交审核；未配置 `CHROME_EXTENSION_ID` 时会自动跳过商店上传，仍可正常发布 GitHub Release：

- `CHROME_EXTENSION_ID`：扩展 ID（首次需手动上传一次商店后获取）
- `CHROME_PUBLISHER_ID`：开发者后台 Publisher ID
- `CHROME_SERVICE_ACCOUNT_CLIENT_EMAIL`：Google Cloud 服务账号邮箱
- `CHROME_SERVICE_ACCOUNT_PRIVATE_KEY`：服务账号 JSON 中的 `private_key`

本地也可运行 `yarn submit:init`、`yarn submit:dry-run` 或 `yarn submit` 进行向导配置与测试。

## 开源许可

本项目基于 [GNU General Public License v3.0 (GPL-3.0)](./LICENSE) 开源。

Copyright © 2026 [PaiJi](https://github.com/PaiJi)
