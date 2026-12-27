# VelAgent

VelAgent 是一个桌面 AI 视频工作台，支持剧本修订、分镜候选审片、多轨剪辑与交付。主片、字幕、音频分轨和版本清单可以从同一条序列输出。

在这个目录运行 `npm ci` 安装依赖，再运行 `npm run electron:dev`。在欢迎页选择「打开样片《失物招领》」体验六镜短片，也可以直接打开旧工程或创建工程并导入自己的素材。

[详细使用说明](./WORKBENCH.md) · [回归测试](../test/README.md) · [GPL-3.0 许可证](./LICENSE)

## 上游与工程兼容

VelAgent 基于 Velorn 0.4.6，固定参考提交为 `3a4f6da6a6f0ed0cc4c272402cc4510099576e20`。项目文件继续使用 `project.comfystudio`，可读取旧工程和旧 ComfyUI 标记。VelAgent 使用自己的桌面应用标识和应用数据目录。连接既有第三方服务时，使用服务实际提供的地址。 [Velorn 上游仓库](https://github.com/VelornLabs/velorn)
