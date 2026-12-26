<div align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="./screenshots/main-dark.webp" />
<img alt="GMPlayer" src="./screenshots/main.webp" />
</picture>
<p>SPlayer enhanced version</p>
</div>
<br />

## 说明

> **本项目基于 imsyy/SPlayer 1.0 进行开发，修复了原作者写出的一些 Bug 以及添加了一些本人喜欢的样式/功能**
> - 支持客户端与网页端
> - 支持现有版本所有功能
> - 新增支持播放与管理本地歌曲

- 本项目采用 [Vue 3](https://cn.vuejs.org/) 全家桶和 [Naïve UI](https://www.naiveui.com/) 组件库及 `SCSS` 开发，客户端使用 [Tauri 2](https://tauri.app/)
- `Tauri` 不再是“在写了在写了”，`Windows`、`macOS`、`Linux` 和 `Android` 都已经支持
- 移动端已适配，但尚未测试完全，**不保证功能全部可用**
- 欢迎各位大佬指点和 `Star` 哦 😍

## 👀 Demo

- [GMPlayer](https://music.gbclstudio.cn/)

## 📦 下载

> 目前放出的都是开发构建，遇到问题欢迎提 [Issue](https://github.com/Burial0268/GMPlayer/issues)

请前往 [Releases](https://github.com/Burial0268/GMPlayer/releases) 下载对应平台的安装包

- `Windows`：`.exe` 或 `.msi`，支持 x64 和 ARM64
- `macOS`：`.dmg`，需要 macOS 11 及以上，如提示"已损坏"请看 [这里](#macos-无法打开应用已损坏提示)
- `Linux`：`.deb`、`.rpm` 或 `.AppImage`，如遇黑屏或卡顿请看 [这里](#linux-wayland-图形兼容)
- `Android`：`.apk`，需要 Android 8.0 及以上。目前的安装包没有签名，需自行签名后才能安装

## 🎉 功能

#### 账号与歌单

- 支持扫码登录
- 支持手机号登录
- 自动进行每日签到及云贝签到
- 新建歌单及歌单编辑
- 收藏 / 取消收藏歌单或歌手
- 每日推荐歌曲
- 私人 FM
- 云盘音乐上传
- 云盘内歌曲播放
- 云盘内歌曲纠正
- 云盘歌曲删除
- 支持评论区及评论点赞
- MV 与视频播放

#### 播放

- 支持 AutoMix 智能混播，切歌时自动对齐节拍并平滑过渡
- 支持一起听歌
- 支持 [UnblockNeteaseMusic](https://github.com/UnblockNeteaseMusic/server)，自动替换变灰歌曲
  - 由于酷我音源不支持 `https`，故网页端替换可能不全面
- 音乐频谱显示
- 音乐渐入渐出
- 均衡器（仅客户端）
- 切换输出设备（仅客户端）

#### 歌词

- 支持逐字歌词和对唱歌词
- 歌词滚动以及歌词翻译、音译
- 支持 [AMLL TTML 歌词库](https://github.com/amll-dev/amll-ttml-db)，找不到时自动换回网易云歌词
- 流体背景/高级歌词 (By [@applemusic-like-lyrics](https://github.com/amll-dev/applemusic-like-lyrics))
- 把喜欢的歌词生成图片分享
- 桌面歌词和迷你播放器（仅桌面客户端）
- 任务栏歌词（仅 Windows）

#### 本地音乐（仅客户端）

- 播放与管理本地歌曲
- 编辑标签、更换封面、导入歌词
- 本地歌单，支持导入 / 导出 M3U
- 下载歌曲（最高支持 Hi-Res），自动写入封面和歌词

#### 其他

- 支持 PWA
- 明暗模式自动 / 手动切换
- 移动端适配
- `i18n` 支持

#### 待办

- [ ] 电台节目支持
- [x] Tauri 跨平台
- [ ] 发表评论

## 😍 Screenshots

<table>
  <tr>
    <td width="50%" align="center"><img alt="主页面（浅色）" src="./screenshots/home.webp" /><br /><sub>主页面 · 浅色</sub></td>
    <td width="50%" align="center"><img alt="主页面（深色）" src="./screenshots/home-dark.webp" /><br /><sub>主页面 · 深色</sub></td>
  </tr>
  <tr>
    <td align="center"><img alt="播放页面：逐字歌词与翻译" src="./screenshots/player.webp" /><br /><sub>播放页面 · 逐字歌词与翻译</sub></td>
    <td align="center"><img alt="播放页面：对唱歌词" src="./screenshots/player-duet.webp" /><br /><sub>播放页面 · 对唱歌词</sub></td>
  </tr>
  <tr>
    <td align="center"><img alt="发现页面" src="./screenshots/discover.webp" /><br /><sub>发现页面</sub></td>
    <td align="center"><img alt="歌单页面" src="./screenshots/playlist.webp" /><br /><sub>歌单页面</sub></td>
  </tr>
  <tr>
    <td align="center"><img alt="评论页面" src="./screenshots/comment.webp" /><br /><sub>评论页面</sub></td>
    <td align="center"><img alt="移动端的主页、播放页与歌词页" src="./screenshots/mobile.webp" /><br /><sub>移动端 · 主页、播放页与歌词页</sub></td>
  </tr>
</table>

## ⚙️ 部署

> Vercel 等托管平台可在 Fork 后一键导入并自动部署

### API 服务（网页端必需）

> 网页端依赖 [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) 运行，推荐部署它的增强版 [api-enhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced)，请确保您已成功部署该项目

- 请在根目录下的 `.env` 文件中的 `VITE_MUSIC_API` 中填入 API 地址

```js
VITE_MUSIC_API = "your api url";
```

客户端已经内置了 API，默认直接请求网易云，不部署也能用。如需使用自己部署的 API，请前往设置将 `网易云接口链路` 改为 `中转服务`

### 网易云解灰 API（可选）

如需使用网易云解灰服务，请前往 [UNM-Server](https://github.com/imsyy/UNM-Server) 部署在线 API 服务并将 `API` 地址填入 `.env` 环境变量中，该服务用于网页端替换无法播放或无版权的歌曲。如不需要该服务，请前往站点的 `全局设置` 中关闭

### 安装依赖

> 需要 Node.js 和 PNPM 12 及以上

```bash
pnpm install
```

### 开发

```bash
pnpm dev
```

#### For Vibe Coding/对于 AI 辅助编程

目前我配置了一份通用的项目文档 `AGENTS.md`，`CLAUDE.md` 是它的软链接，踩过的坑都记在 `LESSONS.md` 里。其中有一条可以用以检验 AI 是否开始遗忘上下文的设定：

> Address the project owner as the **Operator**.

也就是说，当 AI 在总结/思考阶段时对于问题的引用采用的是 `（The user mention that...）用户提到...` 时
可认为 AI 开始遗忘上下文。此时应终止操作，开启新对话。

如果你用的 Coding Agent 不认这两个文件名，也可以进行一样的适配操作
这里为精简项目根目录，故不进行配置，也请勿提交，可在本地自行进行软链接。

### 构建

```bash
pnpm build
```

构建完成后可将生成的 `dist` 文件夹内的文件上传至服务器

### 构建客户端

> 需要 Rust 1.100 及以上、C/C++ 编译器和 libclang，构建 Android 还需要 NDK 和 JDK

```bash
pnpm tauri dev                                # 开发
pnpm tauri build                              # 构建桌面端
pnpm tauri android build --target aarch64     # 构建 Android 端
```

## 🔧 常见问题

### macOS 无法打开应用（"已损坏"提示）

Tauri macOS 构建目前仅使用 ad-hoc 签名，未经过 Apple 公证。从 GitHub Releases 下载的 `.dmg` / `.app` 会被 macOS 附加 quarantine 属性，首次打开时 Gatekeeper 会提示 **"GMPlayer 已损坏，无法打开"** 或 **"无法打开应用程序"**。这不是应用本身损坏，清除 quarantine 属性即可正常打开：

```bash
xattr -cr /Applications/GMPlayer.app
```

若将 App 放在其他位置，请把路径替换为实际位置。macOS 15 (Sequoia) 及以上也可以在首次被拦截后，前往 `系统设置 → 隐私与安全性`，在页面底部点击 `仍要打开`。

维护者如需彻底去除该提示，可在仓库配置以下 GitHub Secrets 启用 Developer ID 签名与公证（CI 会自动生效）：`APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY`，以及可选的 `APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`。

### Linux Wayland 图形兼容

Tauri Linux 端使用 WebKitGTK。部分 Wayland 组合器、显卡驱动或混合显卡环境下，WebKitGTK 的 DMABUF renderer 可能导致 WebGL/Canvas 加速异常、黑屏或渲染卡顿。应用默认会在 Wayland 会话下启用较保守的 WebKitGTK 图形策略；如需排查，可通过启动环境变量覆盖：

```bash
GMPLAYER_LINUX_GRAPHICS=default ./GMPlayer   # 不应用任何内置图形策略
GMPLAYER_LINUX_GRAPHICS=wayland ./GMPlayer   # 优先原生 Wayland
GMPLAYER_LINUX_GRAPHICS=x11 ./GMPlayer       # 通过 XWayland 运行
GMPLAYER_LINUX_GRAPHICS=software ./GMPlayer  # 最后兜底的软件渲染
```

## 😘 鸣谢

特此感谢为本项目提供支持与灵感的项目

- [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi)
- [api-enhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced)
- [YesPlayMusic](https://github.com/qier222/YesPlayMusic)
- [UnblockNeteaseMusic](https://github.com/UnblockNeteaseMusic/server)
- [BlurLyric](https://github.com/Project-And-Factory/BlurLyric)
- [Vue-mmPlayer](https://github.com/maomao1996/Vue-mmPlayer)
- [原作: SPlayer](https://github.com/imsyy/SPlayer)
- [applemusic-like-lyrics](https://github.com/amll-dev/applemusic-like-lyrics)
- [amll-ttml-db](https://github.com/amll-dev/amll-ttml-db)

## 📜 开源许可

- **本项目仅供个人学习研究使用，禁止用于商业及非法用途**
- 本项目基于 [AGPL-3.0 license](https://opensource.org/license/agpl-v3) 许可进行开源，Fork/修改 请遵循 AGPL-3.0 协议要求

## 📢 免责声明

本项目使用了网易云音乐的第三方 API 服务，**仅供个人学习研究使用，禁止用于商业及非法用途。** 本项目旨在提供一个前端练手的实战项目，用于帮助开发者提升技能水平和对前端技术的理解

同时，本项目开发者承诺 **严格遵守相关法律法规和网易云音乐 API 使用协议，不会利用本项目进行任何违法活动。** 如因使用本项目而引起的任何纠纷或责任，均由使用者自行承担。**本项目开发者不承担任何因使用本项目而导致的任何直接或间接责任，并保留追究使用者违法行为的权利**

请使用者在使用本项目时遵守相关法律法规，**不要将本项目用于任何商业及非法用途。如有违反，一切后果由使用者自负。** 同时，使用者应该自行承担因使用本项目而带来的风险和责任。本项目开发者不对本项目所提供的服务和内容做出任何保证
