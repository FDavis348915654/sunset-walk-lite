# sunset-walk-lite · 走到日落

第一人称散步模拟器 Lite：沿着一条林间小路一直走，看太阳慢慢落到山后面。
**单文件纯前端，零构建、零外部素材依赖** —— 所有画面由 Canvas 2D + 自研 WebGL 深度层实时绘制，音乐与音效由 WebAudio 实时合成；附带一个零依赖的 Node 同源 WebSocket 服务，支持多人一起散步、发表情。

> A first-person walking simulator in a single HTML file: procedural 2.5D world, real z-buffer occlusion via a custom WebGL layer, synthesized audio, and optional lightweight multiplayer over a same-origin WebSocket. No build step, no asset packs.

**在线试玩**：<https://ab203bbec0fd16e3f.app.workbuddy.host/?sharecode=D7FT7HYSTX>

![走到日落](docs/screenshots/走到日落样片.png)

---

## 仓库结构

| 路径 | 说明 |
|---|---|
| `sunset-walk-lite/` | **游戏工程本体**，可直接运行 |
| `sunset-walk-lite/index.html` | 全部游戏代码（约 13 万字符的单文件：渲染、地形、音频、联机、UI） |
| `sunset-walk-lite/server.js` | 零依赖静态服务 + 同源 WebSocket 房间广播（手写 RFC6455） |
| `sunset-walk-lite/package.json` | `npm start` 启动服务（仅需 Node，无第三方依赖） |
| `docs/screenshots/` | 游戏截图（README 展示用） |
| `legacy/early-walk.html` | 最早的步行原型留档 |
| `README.md` | 本文件 |
| `AGENTS.md` | **跨 AI / 跨电脑开发记录**：架构、约定、联机协议、踩坑与迭代历史（接手先读） |
| `CODEBUDDY.md` | 指向 `AGENTS.md` 的入口 |
| `LICENSE` | MIT |
| `.gitignore` | 版本控制排除规则 |

## 快速开始

**只玩单机**：直接双击 `sunset-walk-lite/index.html` 就能跑（`file://` 下自动退回单机散步）。

**带联机 / 本机服务器**：

```bash
cd sunset-walk-lite
node server.js          # 或 npm start
# 浏览器打开 http://127.0.0.1:3000
```

同一个链接 / 同一房间的人会互相看见；左上角徽标显示在线人数。也支持 `?room=房间名` 分成不同房间（每房上限 60 人）。纯静态托管（如 GitHub Pages）只能单机散步，联机需要运行 `server.js`。

## 操作

| 动作 | 电脑 | 手机 |
|---|---|---|
| 前进 / 后退 | `W` / `S` 或 `↑` / `↓` | 左下摇杆上下推 |
| 左右平移 | `A` / `D` 或 `←` / `→` | 左下摇杆左右推 |
| 上下左右看 | 按住画面拖动 | 在画面上左右 / 上下滑动（横向松手带惯性） |
| 慢慢走 | 按住 `Shift` | — |
| 坐下 / 起身 | `E` / 空格 | 右下「坐一会儿」 |
| 自动走 | `F` 或右下「自动走」 | 右下「自动走」 |
| 切换第一人称 / 俯视角 2.5D | `V` 或「视角」 | 右下「视角」 |
| 俯视角点地图移动 | 鼠标点击地面 | 点击地面 |
| 暂停 / 继续时间 | `T` | 左上角暂停按钮 |
| 拍照保存 | `P` | 左上角拍照按钮 |
| 音乐开关 | `M` | 左上角音符按钮 |
| 表情 | `G` 或右侧「表情」 | 右侧「表情」 |

## 玩法与特色

- **一条没有终点的路**：沿着小路走过丘陵、溪谷、河流与湖泊，太阳会自动落下、入夜、再天亮。
- **地形起伏**：`groundH(x,z)` 生成连绵丘陵；河流 / 湖泊 / 小溪顺着河谷走，小溪水面沿下游单调下降，河床低于水面、两岸自然抬升。
- **植被与花海**：按二维低频噪声分区——疏林草地、密林、野花丛与花海，树 / 灌木 / 石头 / 芦苇 / 蕨类 / 小树苗按区域分布，越远越淡。
- **长椅与坐姿**：长椅是 11 个盒体、66 个面的真实小模型，可以走过去坐下，坐下 / 起身有 0.52 秒平滑过渡；坐稳后视线回到椅子正面，起身保持当前朝向。
- **小发现**：路边藏着 8 种可以捡的小东西，进度会显示在「怎么玩」面板里。
- **第一人称 / 俯视 2.5D**：俯视角支持点击地图直线走过去、拖拽平移、WASD / 摇杆按屏幕方向走。
- **自动走**：自动沿路前进时视角完全解耦，可以边走边转头看风景，松手约 2 秒后视线慢慢回到路上。
- **联机**：同房间玩家以小人形象出现，有站立 + 4 帧行走循环，头顶显示名字；可以发送 8 种表情气泡。位置约 8Hz 同步，指数插值平滑。
- **音频**：WebAudio 合成的舒缓分解和弦、风声、脚步、虫鸣等，统一走主音量控制。

## 技术要点

| 模块 | 实现 |
|---|---|
| 背景层 | Canvas 2D 画天空 / 云 / 太阳 / 远山 / 飞鸟 / 地面渐变 / 公路 / 雾带 |
| 深度层 | 自研 WebGL：顶点格式 `pos(2) depth(1) fogT(1) uv(2) col(4)`，透视正确深度插值（`w=depth`） |
| 遮挡管线 | ① 地形 / 路面深度预写（只写 z-buffer） → ② solid（长椅面、水面，写深度） → ③ sprites（树、草、人物等，按深度远→近排序，只测深度不写深度） → ④ additive 夜灯光晕 → ⑤ 名字牌 / 表情气泡（关深度测试置顶） |
| 植被 / 物件 | 全部程序化绘制到一张 1024×768 图集，同一张 atlas 批次绘制 |
| 大世界 | 二维区块 `240×240`，按需生成、远离清理；路旁物件按区块确定性生成 |
| 音频 | 纯 WebAudio 节点实时合成，无音频文件 |
| 联机 | 同源 WebSocket `/ws?room=...`，`server.js` 手写 RFC6455；位置 + 表情广播，断线 6 秒自动重连，连不上静默退回单机 |
| 自适应 | 竖屏保持宽广水平视角；横屏 / 桌面按纵向视角下限约 63° 反推水平视角（上限约 112°）；窄屏 HUD 自动收起次要项 |

## 版本

当前版本：**v1.3.4**（左下角显示版本号，每次改动都会递增）。

- 单文件约 130 KB，无外部依赖、无网络资源请求（联机走同源 WebSocket）。
- 支持桌面与手机浏览器（iOS Safari / Android Chrome / 桌面 Chrome / Edge 等）。

## License

[MIT](LICENSE)
