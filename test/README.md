# 调试与回归

基线使用 `reference/velorn/velorn-main.zip` 的提交 `3a4f6da6a6f0ed0cc4c272402cc4510099576e20`。测试使用独立 Electron profile 和合成素材，工作区工程不参与回归。

## 执行

在项目根目录运行：

```sh
node --test test/workbench.test.mjs
cd code
npm run test:production
npm run test:timeline-hotfixes
npm run test:mcp-parity
npm run build
```

在根目录运行桌面测试。测试使用本地端口 5173 和 19790。设置 `VELAGENT_TEST_CLI=1` 还会在真实桌面上检查 OpenCode CLI 的 Agent 入口，并经 MCP 执行粗剪与交付。该桌面测试不向模型提交提示词。

```sh
npm install --prefix test/.runtime --no-audit --no-fund playwright-core@1.66.0
mkdir -p test/.runtime/upstream
rsync -a --exclude='.DS_Store' reference/velorn/velorn-main/ test/.runtime/upstream/
ln -s ../../../code/node_modules test/.runtime/upstream/node_modules

export VELAGENT_ELECTRON="$(node -p 'require("./code/node_modules/electron")')"
export VELAGENT_FFMPEG="$(node -p 'require("./code/node_modules/ffmpeg-static")')"
export VELAGENT_FFPROBE="$(node -p 'require("./code/node_modules/@derhuerst/ffprobe-static")')"
node test/desktop-smoke.mjs --upstream
node test/desktop-smoke.mjs
```

本机测试使用 Electron 28.3.3、Apple Silicon 和 FFmpeg 软件编码。首次 npm 安装遇到二进制下载失败，改用与 Electron npm 包内 SHA-256 校验一致的镜像包和 npm 发布的本机 FFmpeg、FFprobe 二进制。当前工作区已准备好这些本机依赖。Windows、Linux、GPU 模型执行与商业服务计费未纳入本机验证。

## 上游操作映射

| 操作 | Velorn 入口与参数 | 保存和恢复 |
|---|---|---|
| 导入素材 | `import_asset_from_path`，传本地路径及素材类型 | 拷贝项目内素材，资产记录使用项目相对路径保存 |
| 轨道排布 | `add_asset_to_timeline`，以素材 ID、起点与建轨参数指定位置 | 与剪辑页共享轨道，单次放置走原生撤销 |
| 剪切 | `split_clip`，传片段 ID 与秒数 | 同一轨道保留左右片段，操作写入撤销栈 |
| 时间标记 | `add_timeline_markers`，传秒数和名称 | 项目帧对齐，随序列保存 |
| 保存和重开 | `save_project`、`open_project`，按工程目录定位 | 重载项目 JSON 及项目素材 |
| 导出 | `export_timeline`，使用项目画幅和 H.264，轮询 `get_export_status` | 原生后台导出，产物由 FFprobe 和逐帧解码复核 |

## 回归结果

| 场景 | 实测 |
|---|---|
| 固定上游基线 | 导入三段视频和三条 WAV，剪切，保存，重开，导出 144 帧 H.264/AAC。第 48 帧的切点与 2.000 秒的脉冲对齐 |
| 产品样片 | 逐场采用和撤销、锁定场次、候选 A/B、独立替换、批量粗剪撤销、保存和重开成功 |
| 交付包 | 540×960、24 fps、720 帧 H.264/AAC，SRT、三条 48 kHz/30 秒 WAV 和同版本清单。第 216 帧的切点与 9.000 秒的脉冲对齐 |
| OpenCode | 1.19.0 本机握手，以及新建和删除禁用工具的会话成功。模型正文处理、失败和不自动重试由模拟响应验证 |

发现的集成问题包括原生导出时自动切标签导致产品交付提示丢失，现已保留工作台和完成状态。ComfyUI 回环服务在本机未运行，真实模型与商业调用仍未验证。Vite 构建仍报告上游的大包与混合导入警告。

已验证产物包括 [原版同步样片](./results/baseline.mp4)、[《失物招领》交付包](./results/lost-and-found/delivery-a912c94f-62a/manifest.json) 和 [工作台截图](./results/workbench.png)。本轮产品用例 7 项、上游剧作 126 项、时间线 59 项、MCP 132 项全部通过。

## VelAgent 更名验证

桌面测试检查欢迎页和窗口名 `VelAgent`，以及 MCP 标识 `velagent`。设置 `VELAGENT_TEST_LEGACY_PROJECT` 为旧工程的本地副本路径时，测试也会打开该旧工程并验证原有的工作流工具名仍能调用。工作流单测覆盖新旧三代标记。启动图和欢迎页以界面文字显示产品名。

## CLI Agent 回归

在项目根目录运行：

```sh
node test/codex-cli-smoke.cjs
node test/opencode-cli-smoke.cjs
VELAGENT_TEST_CLI=1 node test/desktop-smoke.mjs
```

前两项启动真正的 Codex CLI 和 OpenCode CLI。模型端是回环地址上的合成服务，验证 CLI 全局提供方配置、API 凭据传递、受控 MCP 调用和最终答复。测试使用临时配置和假的密钥。第三项验证桌面 Agent 选择、OpenCode 检查连接、MCP 粗剪预览及撤销和完整交付包。

## 工程工作目录与 Note 回归

```sh
node --test test/prompt-notes.test.cjs test/workbench.test.mjs
node test/codex-cli-smoke.cjs
node test/opencode-cli-smoke.cjs
VELAGENT_TEST_CLI=1 VELAGENT_TEST_NOTES=1 node test/desktop-smoke.mjs
```

CLI 实测断言两种子进程均以含中文和空格的视频工程目录启动。桌面用例从 Agent 输入框发送，核对 Note 实时显示、标签筛选、复制、过滤「请继续」与重开恢复。验证使用回环模型服务或本机隔离的测试端点。
