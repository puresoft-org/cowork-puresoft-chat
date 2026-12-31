# Puresoft Chat for Tuanjie Cowork

在 Tuanjie Cowork 右侧栏收发私聊和群聊消息、发送图文和视频、管理表情包，并在多个工作区之间共享登录状态。

## 一行安装

请先安装 Tuanjie Cowork，确认终端能运行 `codely` 和 Node.js 22 或更高版本。核对仓库来源后执行以下命令，其中 `--consent` 会跳过安装确认。

```sh
codely extensions install https://github.com/YoungTreeTree/cowork-puresoft-chat --scope user --consent
```

仓库已包含扩展清单和运行文件。安装用户无需克隆其他仓库、运行 npm 或修改 Cowork 安装目录。

## 使用 Personal Key 登录

1. 在 Puresoft Chat 客户端打开「设置 → 账号安全」，生成并复制 Personal Key。
2. 在 Cowork 右侧栏打开「Puresoft 聊天」。默认连接 `https://kr.puresoft.dpdns.org/chat`。使用自建服务时，先在扩展数据目录的 `settings.json` 中把 `serverUrl` 设为受信任的 HTTPS 服务地址并重启扩展。
3. 在面板的 Personal Key 输入框粘贴密钥，点击「登录」。请勿把密钥发到聊天中。可在面板中点击「退出登录」清除本地会话。

## 发送与提及

- 文字、引用、图文、视频和表情包会立即显示在当前会话中。上传或发送期间可以继续输入、发送下一条或切换会话。点击失败消息旁的「重试」或「删除」即可处理该条消息。单独发送表情包会带上当前引用，保留输入框里的文字和附件。
- 每条消息可附最多 9 张图片，或 1 个 MP4、MOV、WebM 视频。单张图片上限为 15 MiB，视频上限为 200 MiB，附件配文最多 4000 字。
- 点「附件缩略」可切换到「内联预览」。消息图片、表情、卡片封面和图集、视频优先显示压缩版。打开大图或视频后会在后台载入原版，就绪后自动切换，视频保留进度和播放状态。图集可以用左右方向键翻页。
- 看大图时，点「⋯」可选择「复制图片」「保存原文件」，聊天图片还可「存为表情包」。点击菜单外部或按 Esc 可收起菜单，再按 Esc 关闭预览。
- 未选中文字时，也可按 ⌘C / Ctrl+C 从原图复制 PNG 静态图。「保存原文件」和「保存原视频」下载原始文件，保留动图格式。原版尚未就绪时操作会等待下载完成。复制和下载需要宿主允许相应操作。
- 群聊中输入 `@`，按备注、昵称或用户名搜索，也可以点击消息上方的发言人名字来提及对方。候选行的灰色用户名可区分同名成员。选中后显示昵称，发送时自动换成 `@username`。退格先删除尾随空格，再整段删除提及。
- 草稿和待发队列仅在当前面板内保留。关闭面板或退出账号前，请确认需要保留的消息已发送。

## 本地数据与通知

- 每个工作区通过标准输入输出启动一个 MCP 服务。同一扩展数据目录下的工作区共享一个本地进程，统一管理 WebSocket 连接和会话续期。插件工具仅供 MCP App 面板调用。
- Windows 通过命名管道和本地进程通信，通过 DPAPI 加密 `secrets.json` 并限制访问权限。macOS 和 Linux 通过 Unix 套接字通信，`secrets.json` 以明文保存会话凭据，文件权限为 `0600`。首次读取旧文件时会收紧过宽的权限。
- Windows 下，所有聊天面板不可见时，私聊和群聊提及会触发系统通知。可在扩展数据目录的 `settings.json` 中配置 `"notifications": false` 关闭通知。

## 源码开发与验证

```sh
git clone https://github.com/YoungTreeTree/cowork-puresoft-chat.git
cd cowork-puresoft-chat
npm ci
npm run typecheck
npm run build
npm test
npm run verify:browser
```

开发环境使用 Node.js ≥ 22 和 npm。`npm ci` 会为开发脚本安装固定版本的 Node.js 22，以便早期 22.x 版本也能运行需要 TypeScript 转换参数的命令。

- `vendor/chat-core/` 包含从 [Orca 插件](https://github.com/YoungTreeTree/orca-puresoft-chat) 提交 `18712af` 复用的聊天界面、逻辑和用户 SDK，以及 Cowork 适配。`src/` 包含 Cowork 宿主适配、共享进程和 MCP 服务。
- 构建在仓库根目录生成 `gemini-extension.json`、`bundle/server.js` 和 `bundle/app.html`。更新源码后请同时提交这些文件。
- `npm run verify:browser` 使用本机 Google Chrome，在沙箱 iframe 内加载构建后的 `bundle/app.html`，通过模拟的 MCP 请求和推送测试聊天交互，无需登录。
- 如需在已安装扩展的 Cowork 工作区验证面板和事件推送，运行 `npm run smoke -- --skip-install --workspace "<workspace>" --session "<session-id>"`。省略 `--skip-install` 会用本地版本重新安装用户级扩展。

## 许可

[MIT](./LICENSE) · Copyright (c) 2026 YoungTreeTree
