# VelAgent

VelAgent 是一个桌面 AI 视频工作台，把剧本修订、分镜审片、多轨剪辑和成片交付放在同一个工程里。你可以打开内置样片体验完整流程，也可以导入自己的素材开始剪辑。

## 能做什么

- **剧本与分镜**：逐场修订剧本、锁定已确认的场次、对比分镜候选，预览粗剪后再放入时间线。
- **剪辑与交付**：在多轨时间线编辑画面、声音和字幕，从同一条序列输出主片、字幕、WAV 音频分轨和版本清单。
- **Agent 协作**：可接入本机的 Codex CLI 或 OpenCode CLI，在当前工程中操作。粗剪和交付支持先预览、再确认。

## 快速开始

安装 Git、Node.js 和 npm 后，从源码启动桌面应用。

```bash
git clone https://github.com/BingHanOfUESTC/velagent.git
cd velagent/code
npm ci
npm run electron:dev
```

在欢迎页选择 **打开样片《失物招领》**，体验六镜、30 秒的竖屏剪辑。基础剪辑和导出可在本地完成。使用 ComfyUI 生成工作流或 CLI Agent 时，需要配置对应的工具。

## 文档

- [工作台使用指南](code/WORKBENCH.md)
- [产品设计](docs/VelAgent-AI视频工作台-产品设计.md) · [软件架构](docs/VelAgent-AI视频工作台-软件架构设计.md)
- [调试与回归测试](test/README.md) · [源码目录](code/)

VelAgent 基于 [Velorn 0.4.6](https://github.com/VelornLabs/velorn/tree/3a4f6da6a6f0ed0cc4c272402cc4510099576e20)，沿用 `project.comfystudio` 工程格式，并采用 [GPL-3.0 许可证](code/LICENSE)。
