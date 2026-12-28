# 开发记录 / AI 协作说明（sunset-walk-lite）

> 给下一个接手这个项目的 AI 或开发者看：先读本文件，再读根目录 `README.md`。
> 这里记录工程结构、当前实现、硬性约定、踩坑和迭代历史，保证换电脑 / 换 AI 也能直接继续开发。

## 0. 一句话现状

《走到日落》第一人称散步模拟器：单文件前端（`sunset-walk-lite/index.html`，约 13 万字符）+ 零依赖 Node 联机服务（`sunset-walk-lite/server.js`）。
当前版本 **v1.6.6**；线上地址：<https://ab203bbec0fd16e3f.app.workbuddy.host/?sharecode=D7FT7HYSTX>。

**用户约定（必须遵守）**
- 每次改动都要：**递增版本号**（`#ver` 文本 + `const VER` + 出发界面 `#veilVer` 同步改，每次 +0.0.1），并直接发布线上。
- **用户说「备份」= 执行 `git add` + `git commit` + `git push origin main`**（如改动涉及线上功能，先同步 `publish/` 并发布）。
- 自测要主动多找问题；改完用无头 / Xvfb + Chrome 跑真实截图验证，别只读代码。
- 技术回复给具体函数名、文件路径、关键代码；文档用中文。
- 偏好简单实用方案，避免过度设计；确认方案后直接改代码，不要只给建议。
- 目前**不迁 three.js**（用户明确说画面风格特别，先不用 three.js）；继续用「2D Canvas 背景 + 自研 WebGL 深度层」混合管线。

## 1. 仓库结构与工作流

```text
/workspace                      ← GitHub 仓库根目录（main）
├── AGENTS.md                   ← 本文件（跨 AI 开发记录）
├── CODEBUDDY.md                ← 指向本文件
├── README.md                   ← 项目说明 / 操作 / 技术要点
├── LICENSE                     ← MIT
├── .gitignore
├── docs/screenshots/           ← README 用的截图
├── legacy/early-walk.html      ← 最早的原型留档
├── sunset-walk-lite/           ← **权威源码目录**
│   ├── index.html              ← 全部游戏代码（改这个）
│   ├── server.js               ← 静态服务 + 同源 WebSocket 联机
│   ├── package.json
│   └── package-lock.json
└── publish/                    ← 本地部署副本（已 .gitignore，不进仓库）
    ├── index.html              ← 由 sunset-walk-lite/index.html 拷贝
    ├── server.js / package*.json
```

- **改代码只改 `sunset-walk-lite/index.html`**（联机改 `sunset-walk-lite/server.js`）。
- 发布线上时把文件同步到 `publish/`（部署平台目录），然后调发布脚本（当前沙箱路径）：
  ```bash
  cp /workspace/sunset-walk-lite/index.html /workspace/publish/index.html
  cp /workspace/sunset-walk-lite/server.js /workspace/publish/server.js
  cp /workspace/sunset-walk-lite/package.json /workspace/publish/package.json
  node --check /tmp/sw.js   # 把 <script> 抽出来做语法检查
  node /root/.codebuddy/skills/sites/scripts/publish.js --dir /workspace/publish --language node
  ```
  （其他机器上如没有该发布脚本，直接把 `publish/` 当作 Node 项目 `node server.js` 部署即可。）
- 本地预览联机：`cd sunset-walk-lite && node server.js`（默认 3000 端口，`PORT` 可覆盖）；`index.html` 直接双击也能单机玩。
- Git：`origin = https://github.com/FDavis348915654/sunset-walk-lite.git`，分支 `main`。
  当前沙箱 **SSH 出站被网络拦截**，统一用 HTTPS + `gh` 凭据推送（`gh auth setup-git` 后 `git push origin main`）。
- 原 `publish/` 和 `.cloudstudio`、`.codebuddy/` 都被 `.gitignore` 排除，不要提交。

## 2. 渲染管线（核心）

文件 `sunset-walk-lite/index.html` 单文件内是 IIFE 结构，约 2500 行。画面分两层 canvas：

- `#game`（Canvas 2D，z-index 0）：背景/地面/路/雾/粒子，以及无 WebGL 时的 2D 回退。
- `#gl`（WebGL，z-index 1，透明叠在 2D 上）：所有需要真实遮挡的物体，**统一 z-buffer**。

### 每帧顺序（`draw()`）

1. 俯视：`glClearOnly()` + `drawTop()`（纯 2D 俯视 2.5D，GL 清空）。
2. 第一人称 2D 背景：`drawSky → drawClouds → drawSun → drawMountains → drawBirds → drawGround`。
3. `terrainClipPath()` 裁剪后：仅 `!GL.ok` 时画 2D `drawRoad` / `drawWater`；然后 `drawFog`。GL 模式下公路和水都在 GL 深度层绘制。
4. `GL.ok` 时：`drawParticles(sky)` → `drawObjectsGL(sky)`；否则回退 `drawObjects(sky)` + `drawEmotes2D()`。

### WebGL 深度层（`drawObjectsGL`）

顶点 10 个 float：`pos(2) depth(1) fogT(1) uv(2) col(4)`；单位置索引，不排序顶点，直接按桶拼进 `GL.verts` 后一次 `bufferData`。

着色器：`gl_Position = vec4(ndc.xy*w, z*w, w)`，**w = 视深度 a_depth**，实现透视正确深度插值（不要改回 `w=1`，否则大面片内部深度会偏）。`near=8, far=1690`；预乘 alpha，混合 `ONE, ONE_MINUS_SRC_ALPHA`。

桶（按绘制顺序）：
1. **depthOnly**（`pushPoly(..., kind=4)`）：只写深度、`colorMask(false)`。包含三组深度预写条带：
   - 溪谷走廊：横断面 `CREEK_OFF` 25 列（河道 ±15 内加密到 4~9 单位，避免粗三角面跨过河槽把水切块），纵向 `GL.DSEGS`（30/80/160/240 单位，近密远疏）；
   - 公路条带：`ROAD_OFF` 5 列 × `pathX±(HALF+2)`；
   - 河流/湖岸：`RIVER_F` 15 列按 `riverHalf` 比例。
   地形深度带 `+1.2` 偏移防 z-fight。**曾因横断面采样太粗（9 列）导致水面出现矩形色块，改密后修复**。
1.5) **road**（独立纹理 `GL.roadTex`，写深度）：公路四边带 UV（u=横向 0..1、v=z/300 纵向 REPEAT），绘制带砂砾/磨痕/落叶的土路纹理；无 WebGL 时仍回退 2D `drawRoad`。
2. **solid**（写深度、混合普通）：长椅面（`benchGL`，11 盒 66 面 `BENCH_FACES`）+ **水面**（`pushPoly(..., kind=3)`，小溪用 `creekSurf`、河流用 `riverSurf`，按 `GL.WSEGS` 16/36/84/150 切段，每段 `terrainOcc<.1` 跳过）+ 水面细水纹放在 sprites 桶（depth 减 3 浮在水面上）。
3. **sprites**（只测深度不写深度，按 depth 远→近排序）：树/草/花/灌木/石头/树苗/芦苇/蕨/路牌/路灯/小发现/长椅影子/人物/蝴蝶/落叶/水纹。人物 `SPR.peer[peerFrame(pr)]`：0 站立 + 1~4 行走帧。
4. **adds**（`blendFunc(ONE, ONE)`）：夜灯光晕。
5. **overlay**（`disable(DEPTH_TEST)`）：其他玩家名字牌（`glLabel` 纹理缓存）+ 表情气泡（`glEmoteTex` 缓存）+ 自己发出的表情（屏幕中下方）。

图集：`glSpritesInit()` 用 `makeSprite` 复用 2D 绘制函数生成各帧，`1024×768` shelf packing，`glTexFromCanvas` 做 CPU 预乘 + 垂直翻转。所有 sprite 从 `GL.SPR` 取 UV；`GL.atlas` 绑定一次。

### 地形与水体

- `groundH(x,z)`：原丘陵 `80sin(z*.0016+.6)+40sin(z*.0031+2.1)+20sin(x*.0019+z*.0009+.9)+14sin(z*.0089+x*.0031+1.3)`；河流 `-10exp(-dr²)`；
  **小溪河谷**：中心 `creekX(z)`，水面 `creekSurf(z)=64 - z*.034 - 3.5*sin(z*.0042+.8)`（对 z 单调下降 → 水往 +z 流）；河床中心深 6、水边齐水面、岸坡 `.38/单位`；`42→reach` 处 smoothstep 接回自然地形；右侧 `reach = gap-26`（不改变路面地形，实测与旧 groundH 在路中心完全相等），左侧 `-300`。
- `inWater(x,z,pad)`：河流半宽 `riverHalf` / 小溪 `CREEK_HALF=15`。
- `computeSil()`：`SIL_N=64` 列、t 从 5 起步长 1.2 的射线步进求地形天际线，供 `terrainClipPath()` 裁剪 2D 背景/回退层；**采样过疏会让 2D 地面轮廓和回退路面被裁坏，别降回 40 / 1.27**。
- 2D `drawRoad` 里 `oc=terrainOcc(...)` 控制路段 alpha，`clip` 到地形轮廓；**这是当前已知“路面被背景遮住/发暗”问题要排查的地方（见 §7）**。

### 大世界与植被

- 区块 `CH=CG=240`，`getChunk2(cx,cz)` 按确定性随机生成树木/草/花/灌木/石头/树苗/芦苇/蕨/花海，`inWater(x,z,6)` 剔除水中物件；离相机 >14 块清理；`BOUND=2600` 大世界最外缘空气墙（离路中心，移动时硬夹紧 + 提示，俯视点击同样夹紧；水不再拦路），`GENPAD=1900`。
- 道路物件 `roadObjsFor(cz)`：每 6 块路灯、每 10 块长椅（`cz%10==5`）、每 12 块路牌、26% 概率小发现。
- 视角：`resize()` 里竖屏保持 `hfov=1.6-.22*ar`；横屏 `hfovWide=2atan(tan(.55)*ar)`，取 max 并 clamp 到 1.95（横屏纵向约 63°、水平 95~106°）。
- 俯视：`TILT=.62`、`EO=1/TILT`，`topView` 开关（V / 视角按钮）；点击地面 `tapTarget` 走过去；`topPan` 拖动平移；人物/长椅/水/联机玩家与表情均 2D 绘制。

### 交互状态机

- 坐椅：`sitting/sitState: idle|down|sit|up`、`sitT`、`SIT_DUR=.52`、`benchSeat(o)`；仅 `down` 时插值 yaw 转向椅面，`up` 保持当前朝向；坐稳后跳过该椅渲染；俯视用 `drawPersonTop(...,seated)`。
- 自动走：`autoWalk`、`autoDirX/Z` 沿路；视角与移动解耦（`viewLookT=2.2` 松手后回正）；前后输入/坐下/F 停止。
- 照片：`snap()` 生成下载 canvas；小发现：`PICKS` 8 种，`picked/found`；统计存 `localStorage("sunset_stat")`（注意：只累计 dist/steps，位置每次重开从 z=0 开始，所以截图里程 ≠ 当前 z）。
- 音频：WebAudio 合成，`AC`/`master.gain=.62`，`softTone` 分解和弦，`toggleSound` 统一开关。

## 3. 联机

- 客户端 `net`：`netStart()` 连 `ws(s)://location.host/ws?room=<room|默认lobby>`；`net.me="散步者NNNN"`；`net.sendT` 每 0.12s 发 `{t:"pos",x,z,y}`（服务端丢弃 yaw）；`net.peers` 指数插值 `*.7*dt`（实际 `(tx-x)*min(1,dt*7)`）。
- 收到 `{t:"p"}` 建 peer：`{x,z,tx,tz,n,last,dirx,dirz,spd,walk,ph,emote}`；`{t:"emote"}` 设置 `pr.emote={e,t0}`；`{t:"bye"}` 删除；6s 无消息删除；断线 6s 重连，失败退回单机（`#netBadge` 显示“单机散步”）。
- 行走动画速度由「目标-当前位置滞后量 ×7」估算（`netUpdate`），驱动 `walk/ph/peerFrame/peerPose`；俯视朝向用 `dirx/dirz`。
- 表情：`EMOTES=["👋","❤️","😄","👍","😮","😢","🙏","✨"]`；`sendEmote(e)` 本地 `myEmote` + 发送 `{t:"emote",e}`；按钮 `#emoteBtn` / 面板 `#emotePanel`，快捷键 G；气泡显示 2.8s 上飘淡出。
- `server.js`：零依赖手写 RFC6455，`/ws` upgrade，按 `room` 分组（`[^\w-]` 过滤，24 字符内，60 人上限），转发 `pos→p` 与 `emote`（每人 250ms 限频，`Array.from` 截 2 个码点），不保存状态；30s ping；静态文件服务 + `/health`。
- `sharecode` 参数客户端会带上，但服务端目前不校验（勿当密码）。
- 自测钩子（页面内，供自动化）：`window.__walk()`、`__walkAt(t)`、`__walkTp/__walkSet/__walkPlace`、`__gl()`（含 stats: solid/sprites/water/depth/names）、`__creekInfo(z)`、`__peerAdd/__peerMove/__peerDel/__peerEmote/__peerState`。

## 4. 源码快速索引（`sunset-walk-lite/index.html`）

| 功能 | 位置/名字 |
|---|---|
| 版本号 | `#ver` + `#veilVer` + `const VER`（三处一起改） |
| 响应式 / FOV | `resize()` |
| 地形/水 | `pathX / riverHalf / riverX / creekX / creekSurf / groundH / riverSurf / inWater / computeSil / terrainOcc / terrainClipPath` |
| 区块生成 | `getChunk2 / roadObjsFor` |
| 投影 | `proj / projRaw / projElev / clipRoadQuad`；俯仰 `cam.pitch` 通过 `horizon` 偏移实现 |
| 2D 背景 | `drawSky/drawClouds/drawSun/drawMountains/drawBirds/drawGround/drawFog/drawParticles`（`drawRoad/drawWater` 仅 `!GL.ok` 回退用） |
| GL 公路纹理 | `glRoadTex()`（512×1024 程序化土路贴图）、`road` 桶 kind=5、UV `(横向0..1, z/300)` |
| 2D 物体（回退+俯视） | `drawObjects / drawTop / drawTree / drawBush / drawBenchTop / drawPersonTop / drawPeer / drawEmoteBubble2D / drawEmotes2D` |
| GL | `glInit / glTexFromCanvas / makeSprite / glSpritesInit / glLabel / glEmoteTex / drawObjectsGL` |
| 联机 | `netStart / netUpdate / sendEmote / toggleEmotePanel` |
| 交互 | `update / doInteract / benchSeat / standUp / toggleView / toggleAuto / snap` |

## 5. 测试与验证方式

仓库本身不带测试脚本；历史验证用的临时脚本在沙箱 `/tmp`（如 `peer_test*.py`, `creek_test.py`, `water_test.py`, `depth_test.py`, `block_test.py`, `fov_test.py`, `audit.py`）。核心手段：
- 语法：抽取 `<script>` 到 `/tmp/sw.js` 后 `node --check`。
- 无头 Chromium（`--headless=new --disable-gpu`）：验证 2D 回退路径、UI 布局、逻辑边界。
- **Xvfb + google-chrome（SwiftShader/ANGLE）**：验证 WebGL 路径（`glh.py` 风格：`/json/list` + CDP，`preexec_fn=os.setsid`，结束 killpg）。可截图对比、`window.__gl()` 看 errs/stats、`__peerAdd` + `__peerMove` 模拟联机、`__creekInfo` 验单调/断面。
- 每次改完至少检查：console exception、`__gl().errs`、关键视角截图（路上、溪边、俯视、夜晚/清晨、横屏/竖屏）。
- 联机协议可用两个 Python websocket 客户端对 `server.js` 验证。

## 6. 迭代历史（近期）

- v1.2.5：WebGL 真 z-buffer + 预乘 alpha + 图集合批；修边缘亮线。
- v1.2.6：联机名字牌进 GL 置顶（不再被草树遮挡）；他人 4 帧行走动画 + 俯视朝向；新增联机表情（按钮/面板/G，服务端转发限频，气泡 2.8s）。
- v1.2.7：窄屏顶部 UI 紧凑布局（≤520px 隐藏分隔线/缩小按钮、≤359px 隐藏步数、HUD max-width 防重叠、netBadge 下移）。
- v1.2.8：小溪改为单调下降水面 `creekSurf` + 河谷断面（河床-6、岸边抬升、右侧不碰路面）+ 顺流水纹。
- v1.2.9：小溪/河流水面从 2D 移入 WebGL 深度层（`pushPoly`、solid 写深度、水纹进 sprites）。
- v1.3.0：新增地形/路面深度预写（depthOnly）+ 顶点着色器透视正确深度（`w=a_depth`）+ `computeSil` 加密到 64列/1.2。
- v1.3.1：溪谷深度网格横断面从 9 列加密为 25 列（河槽附近 4~9 单位），修水面被矩形色块遮挡。
- v1.3.2：横屏/桌面 FOV 优化（原来 `1.6-.22*ar` 越宽越窄；现在横屏按纵向 ≥63° 反推，16:9 约 95°、手机横屏约 106°，竖屏不变）。
- v1.4.9 / v1.5.0 服务器：`ROOM_MAX=8`，房间满员不再拒绝，而是自动溢出到同系列新房间（`baseRoom` 满 → `baseRoom-2` → `-3`…，房间名后缀截到 24 字符；`welcome` 带实际 `room`；各房间广播互相隔离）。实测 19 人分到 8/8/3 且跨房收不到消息。
- v1.6.6：声音开关平滑过渡——用户反馈关声音时有一声刺耳的“啪”；原因是 `toggleSound` 直接写 `master.gain.value=0/.62`，阶跃切割正在播放的风声/环境音。① 新增 `fadeMaster(target,dur)`：`cancelScheduledValues(now)` → `setValueAtTime(cur,now)` → `linearRampToValueAtTime(target,now+dur)`（异常时回退直接赋值），位于 `audioInit` 之后。② `toggleSound`：关 0.12s 渐隐、开 0.18s 渐显（`fadeMaster(muted?0:.62, muted?.12:.18)`）；`bStart` 启动音频也走 `fadeMaster(...,.08)`（创建时 `master.gain.value` 初值保留）。③ `muted` 仍立即翻转，新触发的 `tone/softTone/noise` 直接跳过，只让已发声的节点随 master 淡出。④ 自测（手机视口 + 真实 CDP 点击）：`__audio().vol` 关声 0.62→0.4→0.18→0（约 108ms，符合 0.12s 线性），开声 0→0.15→0.29→0.44→0.59→0.62（约 200ms，符合 0.18s），全程无异常、按钮 ♪/♪̸ 与 `muted` 状态同步。
- v1.6.5：太阳东升西落 + 全面自测——① 新增 `sunAzAt(t)` / `sunElevAt(t)`：日落在西 `SUN_AZ=.12`（路前 +z），日出在东 `SUN_AZ+π`（身后），白天 az 从 `SUN_AZ+π` 经右侧正午 `SUN_AZ+π/2` 递减到 `SUN_AZ`，夜间 `SUN_AZ-π*w` 继续绕回，全天转一圈连续；`drawSun` 用方位角差 `d=sunAzAt(clock)-cam.yaw`（归一到 ±π）判可见；所有影子 `sunSide` 由固定 `SUN_AZ` 改为 `sunAzAt(clock)` 跟随太阳方位。② 顺带修正夜间半弧映射分母 `.33→.34`（原午夜 e=0 且 0 点附近出现 e>0 小跳变；现在午夜 e≈-1、与日出/日落连续）。③ 2D 回退路径 `drawObjects` 的长椅也改为允许越过近平面、不按距离淡出（与 GL 路径一致，`benchFacePoly` 裁剪）。④ 自测：正向自动走 300→389、背向 300→214；长椅 35/15 距离完整、点击坐下 `sitting/sitState=sit`；俯视走瓦片 32fps、两名假玩家+表情显示正常；WS ping→pong、远端位置出现、leave 后在线数-1；旋转横屏画布 1266×585；禁 WebGL 回退：第一/俯视/长椅 2D 路径无报错；日出东向截图见低空太阳、面向西清晨看不到太阳（在身后）、正午在右侧高空。
- v1.6.4：自动走跟随面向方向——原来 `toggleAuto` 后 `ahead=cam.z+140` 永远朝 +z 走，背对路（面向 -z）时也会强行掉头；新增 `autoSign`：启动时按当前面向 `(sin yaw,cos yaw)` 与道路切线 `(pathX(z+10)-pathX(z-10), 20)` 的点积取 ±1（启动时锁定，漫游看风景转 180° 不会中途反走），`ahead=cam.z+autoSign*140`，视线回正也朝该方向；俯视模式同样生效；提示文案改为“沿路朝你面向的方向走”。实测正向 z 300→428、背向 300→123 且 yaw 收敛到 π、中途转头方向不翻转、俯视背向 300→130。
- v1.6.3：云朵不再糊成大片黄斑——用户反馈“还是有大片黄颜色的背景”（实为日落时云团过大过亮）：`csz` 半径 `60+vh*.12*sz` → `30+vh*.058*sz`（手机单云直径从近 400px 缩到 130~190px），日落云色 `[255,170,140]`→`[255,188,155]`、与天空混合比 .62→.52、透明度 `(.34+amb*.34)*(1-night*.42)` → `(.24+amb*.22)*(1-night*.5)`，并多叠一小团 `ell(x-w*.22,y-w*.12,w*.34,w*.16,a*.8)` 让轮廓不像一块平椭圆。
- v1.6.2：太阳光晕收敛——原 `rad=max(70,vh*.18)*(1+drop*.25)`（≈190px）配 `ga≈.58` 的径向光晕，太阳沉到山脊后光晕仍在空中形成“大片黄/橙斑”；改为：圆盘半径 `rr=max(9,vh*.026)` 不变、光晕仅 `haloR=rr*3.4`（≈74px）且 `ga=.52*(1-amb*.42)`；另加贴地平线的扁宽暖色霞光带（`translate(sx,horizon+2);scale(1,.34)` + 径向渐变宽 `max(190,vw*.82)`，`ag=clamp((.55-e)/.55)*vis`，alpha 峰值 .30）随太阳下沉渐显、e<-.5 渐隐。
- v1.6.1：自己的表情气泡再下移一点——`vh*.58` → `vh*.62`（GL overlay 与 2D 回退同步），在屏幕中心以下约 12% 处，更贴近“中间偏下”的观感。
- v1.6.0：自己发出的表情气泡上移——原来 GL overlay 在 `vh*.76`、2D 回退在 `vh*.74`（贴近底部，选完表情还要低头找）；改为屏幕中间偏下 `vh*.58`（`addOverlay(tx.tex,vw*.5,vh*.58-emoteRise(age)*1.4,...)` 与 `drawEmoteBubble2D(myEmote.e,vw*.5,vh*.58,58,age)` 同步），实测气泡中心约在屏高 54%~60%（随上飘），不挡摇杆和右侧按钮；他人头顶表情位置不变。
- v1.5.9：联机抗掉线（参考业界 WebSocket 重连/心跳实践：websocket.org reconnection & heartbeat 指南、websockets 库 keepalive 文档）——① 重连退避加随机抖动：`onclose` 里 `base=quick?.35:min(2.5,.5*1.6^tries)`，`retryT=base*(0.5+random*0.5)`，避免抖动；② 会话恢复宽限：客户端每次页面加载生成 `net.sid` 带在 ws URL `&sid=`，服务器 `sidMap` 记录 `sid→id`，非主动断线时保留旧 id 8s 再广播 bye（期间重连复用同 id，其他人看到的是位置继续更新而不是“闪退+重进”）；主动 `leave`（`pagehide` 发送）立即清理并广播 bye；`GRACE_MS=8000`；③ 心跳/探活：客户端每 2s app ping，14s 无任何服务端消息才断线重连；`netKick` 挂 `online`/`visibilitychange` 只做 2.5s 原地探活（不立刻断开），避免切后台回来误掉线；服务端协议 ping 周期 30s→20s；④ 掉线不清 `peers`，对端 15s 无更新才移除；`netBadge` 断线显示“联机重连中…”；新增 `window.__net()` 调试钩子。实测：断服 4s 重启后 1s 内恢复在线并重新收到对端；主动 leave 立即 bye；静默掉线 8s 宽限期后 bye；同 sid 重连 id 不变。
- v1.5.8：取消自动分房，回到单房间体验——用户反馈“没有分房间之前的效果好”：v1.5.0 的 `ROOM_MAX=8` + 满员溢出 `lobby → lobby-2 → …` 会把同一链接进来的朋友拆到不同房间（尤其有旧连接/多开占位时互相看不到）；`server.js` upgrade 改回单房间 `room = ?room || "lobby"`、上限 `ROOM_MAX=60`（满 60 才 503），不再自动生成 `-2/-3` 分房；`?room=` 自定义房间与广播隔离仍保留。实测 12 个客户端全部进 lobby 且互相收得到 pos。
- v1.5.7：暂时关闭动态分辨率——用户反馈动态降档后反而更卡（逐档 `resize()` 重设画布 + 俯视清空重烘瓦片带来顿挫）；移除主循环里 `ftAvg/DP_MIN/lastAdapt` 自适应逻辑，固定按初始 `dprCap` 渲染（触屏 1.5 / 桌面 2，`dpr=min(devicePixelRatio,dprCap)`），保留窗口 resize 时的正常重设。后续若要恢复需避免在俯视频繁重烘（或改为只降绘制分辨率不重设缓冲）。
- v1.5.6：联机半开连接修复——手机切网/息屏后 TCP 可能已断但 WebSocket `readyState` 仍是 1（收不到也发不出），对端就表现为“能看到人但卡住不动”；① `server.js` `handleMsg` 支持 `{t:"ping"}` → 回 `{t:"pong",t0}`；② 客户端 `net` 增加 `lastMsg/pingT/quick`：`onmessage` 刷新 `lastMsg`，`netUpdate` 每 2.5s 发 ping，超过 9s 没有任何服务端消息就 `close()` 并快速重连（`net.quick` → `retryT=.4s`，正常断开仍 6s）；③ 新增 `netKick()` 挂在 `online` 与 `visibilitychange(visible)`：回到前台/网络恢复时若 `lastMsg` 超过 4s 立即主动断开重连，不再等重试计时。实测心跳 pong、对端位置 120→130/z 300→340 插值更新、在线人数正常。
- v1.5.5：长椅近距表现 + 太阳日出日落轨迹——① 长椅不再靠近时整块淡出/零件消失：`drawObjectsGL` 里长椅单独投影（中心可越过近平面，仅 `ff<-160` 跳过；移除 `al=clamp((p.f-26)/30)` 的近距离淡出，`al=occ`），新增 `benchFacePoly` 在相机空间对每个面做 `BENCH_NEAR=14` 的 Sutherland–Hodgman 近平面裁剪再投影（`benchGL` 用 `pushPoly` 扇形三角化，2D 回退 `benchPush` + `drawBenchFace` 同步支持 n 边形）；近距阴影 `shF=clamp((p.f-18)/80)` 渐隐防大块半透明糊屏；② `drawSun` 重写：太阳高度 e 用正弦日弧（日出 .01 → 日落 .67 走 `sin(πu)`，夜间 `.67→1.01` 用 `-sin(πw)` 半弧接回，全程连续、无 clock 区间硬切），`sy=horizon-e*250`、`e=0` 正好地平线；太阳本体改到 clip 内绘制，随下沉被远山脊线（约地平线上 100px、对应 e≈.41，约 .10 出现 / .58 沉没）逐帧遮住；`e<0` 时 `vis=(e+.5)/.5` 让径向光晕压在视平线上（霞光）渐隐到 e=-.5（约 .725 晚 / .945 晨），光晕与本体共用 `warm` 由暖黄渐红。③ 实测序列（0.08→0.16 日出、0.50→0.72 日落）连贯无跳变，长椅 150→8 距离全程完整实体。
- v1.5.4：帧率再优化（俯视静态层瓦片缓存 + 热路径瘦身）——① 俯视 `drawTop` 重写：把路（3 条填充带）、路面砂砾、河水/溪水、草花/灌木/石头（合并 Path2D 按色填充）按 240×240 世界区块惰性烘焙成**地面层**位图，树冠单独烘**树冠层**（回看 chunk 范围 z 方向 -320：树冠中心在树干基部上方 `h*.52*EO`，最高 ~310）；每帧只做十几次 1:1 `drawImage`（设备像素对齐取整，`topVis` 保护本帧可见块不被 LRU 淘汰，桌面大视口按可见块数动态放宽上限 `TOP_MAX`），首次进入/缩放变化 `topWarm` 同步重烘、平时每帧最多补 3 块；② 昼夜/环境光不重烘：瓦片按 amb=1 原色烘焙，渲染时整屏 `globalCompositeOperation="multiply"` 乘一次 `k=[.28+.72amb, .3+.7amb, .36+.64amb]`（`shade(c,amb)=c*k` 逐通道等价；但 `mix(shade(c,amb),亮色,t)` 的少量路面亮带会与原值差几级，肉眼不可辨）；结构物（路灯/长椅/路牌/收集物）仍逐帧按 z 现画（含 picked 状态），人物原色画在乘法之后、暮色/夜晚叠加之前；③ 第一人称 JS 热路径：`groundH` 重写为共享 `bz/pathX` 且河/溪/路肩按距离早退（`hillsH` 保持原式，30 万随机点数值对比 maxdiff 2.4e-14）；`terrainOcc` 采样 n 降到 `ceil(dist/130)`/`coarse ceil(dist/240)` 且 `ex>=30` 提前返回；`computeSil` 每隔一条射线（33 条）线性插值补齐、步进 1.2→1.26、触发阈值 2.2→4.2；`projRaw` 加每帧清空的 `ghPCache`（路面/岸坡条带共享顶点）；④ 自适应：`DP_MIN` .65→.55、周期 700→600ms。实测 SwiftShader（390×844 触屏模拟）：俯视固定 dpr1.5 由 9→30fps、自适应到 0.65 时由 6~8→58~61fps（真实 GPU Canvas2D 更轻）；行走时 groundH 总耗时 125→70ms/s、调用数 225k→130k/s。
- v1.5.3：性能优化（俯视 Canvas2D 批处理重构 + 自适应提速）——① `drawTop` 物体渲染重构：`batchAt(chunk)` 为每个 2D 区块懒生成并缓存 Path2D（tuft/flower/crown/crownHi/sapling/reed/fern/bush/rock 分色），每块只按非空类别 `_tp.ne` 填充，去掉每帧重建上万段路径与按对象 `ell` 调用；树影/树干不再画（大面积半透明椭圆+密集细长矩形在软件光栅最贵），trees 统一批次后画；人物（me/peer）删掉旧 list 末尾，改在树冠之后统一绘制（始终可见，不再需要近树半透明）；② 俯视道路三遍粗描边（宽 112/130/90、lineJoin round）改为三条多边形填充带 `roadBand`；③ 动态分辨率 `dprCap` 自适应从 1s 一次改为 700ms，`ftAvg>26` 大步降（-.3/-.18）、`>19.5` 小步 -.12、`<13.5` 连续 3 次才 +.06；④ 本轮无 GPU 的 SwiftShader 环境 CPU 采样 96% 在 JS idle，瓶颈是 Canvas2D Skia 软件光栅（fill），故主要靠减少绘制调用/面积；实测俯视由 7-9fps 提到 ~13-14fps（SwiftShader），真实手机 GPU 加速 Canvas2D 上收益更大。
- v1.5.2：① 路面平整：`hillsH` 放缓纵向起伏（66*sin(z*.0013+.6)+26*sin(z*.0022+2.1)+16*sin(x*.0019+z*.0009+.9)+6*sin(z*.0042+x*.0031+1.3)，原 80/.0016、40/.0031、20、14/.0089），沿路坡度 p50 6.3→3.1°、p90 14.7→7.1°、>8° 路段 36.9→5.1%；`groundH` 末尾加路面横向找平：off=x-pathX(z)，右肩 flat=HALF+68(124)/blend30，左肩（靠溪）flat=HALF+4(60)/blend22，`lerp(hillsH(pathX(z),z),h,smoothstep)`，路宽 ±50 横高差=0，左肩保留溪谷；② 长椅只放平地：`roadObjsFor` 里 bench 在区块内 `zC+12+i*5.6 (i<40)` 依次原侧/另一侧试位，四角 `(±36,±14)` 的 `groundH` 极差 ≤1.7，找不到则不放；统计 60 块→50 把（43 右/7 左、10 块跳过），最大极差 1.69；③ 天空随俯仰：云/星/鸟的高度偏移由 `*horizon*1.05` 改为固定 `vh*.47*1.05`，抬头时与地平线等量下移（原按 horizon 比例只下移一部分，相对地平线上漂）；月亮/太阳原为固定偏移不变。
- v1.5.1：坐姿剪影重画（用户反馈“像站着/不像坐”）——`drawPeer(pose.sit)`：躯干坐低（16.6×22，顶 SEAT+22）、头中心 SEAT+28 / 发冠顶≈52.5*s（比站姿 58.5*s 明显矮一截）、屈膝双膝为裤色圆团（膝 y-12*s，小腿内收垂地至 y-1.7*s + 鞋）、双臂肩→肘在外侧再向内把肤色手放腿上；`peerHeadH=55.5-5.5*sitV`；俯视 seated 同步降低（腿 11EO、身 14EO、头 30/36EO）；GL 坐姿深度偏移保持 f-19.5*sitV。
- v1.5.0：坐下姿态与长椅整体重做——① 长椅尺寸：`BENCH_BOXES` 座面顶 28→14（腿 0..8、板 8..14、靠背 34..44 / 20..30、立柱 8..44、扶手 30..34），`benchPush/benchGL` 阴影 `ry` 28→18，`drawBenchTop` 俯视同步（背板 14..44、座板 14、立柱 14..42），座高≈人物腿长(14)/身高(58.5)的 24% 正常比例；② 坐姿 `drawPeer(pose.sit)` 重写：复用站/走同一套尺寸配色（躯干 17×27、头 r7.5、腿宽 5、臂 4.2、同裤/鞋/肤/发色），`SEAT=14` 臀坐椅面、小腿 (SEAT+2.5)→0 垂地、躯干底坐实在 SEAT 上、双臂垂腿侧、头顶≈59.5*s 与站姿 58.5*s 基本等高；`peerHeadH=55.5+4*sitV`；③ GL 坐姿 sprite 深度 `f-19.5*sitV`（原 f-2），整人盖在长椅面前，避免座板/靠背横板把坐姿切成两截（背面/正面/侧面/俯视验证完整）；④ 俯视 `drawPersonTop(seated)` 高度按座面 14 调低（腿 13EO、身 16EO、头 33/39EO）。
- v1.4.8：① 设置记忆：`sunset_set` 存 `{muted,paused,topView}`，`toggleSound/togglePause/toggleView` 调 `saveSettings()`，启动时 `settings` 读取后赋给 `muted/topView` 并 `paused=settings.paused`，`syncSettingsUI()` 同步按钮图标；`audioInit` 的 master 增益也按 `muted?0:.62`。② 出生点随机：`#bStart` 点击时 `z0=16+rnd*144`、`x=pathX(z0)+(rnd*2-1)*30`、`yaw=atan2(pathX(z0+140)-pathX(z0),140)`，重置 `camGroundY/eyeH/bob`，避免同房间多人叠在同一点。
- v1.4.7：联机坐姿同步——协议 pos 增加 `y`（朝向）与 `s`（坐姿 0/1），`publish/server.js` 与 `sunset-walk-lite/server.js` 同步转发；客户端 `netUpdate` 平滑 `pr.sitV`（坐时 `walk` 不再计移动），`peerFrame` 坐姿返回帧 5，`S.peer` 增加第 6 帧（`drawPeer` 新增 `pose.sit` 分支：臀坐椅面约 27*s、大腿 26.5→21*s、小腿垂到地面+鞋、双臂垂在身侧、头中心 59.5*s，头顶 `peerHeadH()=55.5+12.5*sitV`）；GL 坐姿精灵 `f-2` 防座板切割；名字/气泡（GL、2D 回退）按 `peerHeadH` 贴头顶；俯视 `drawPersonTop(...,seated)` 使用坐姿并按同步 `yaw` 决定腿朝向；调试钩子 `__peerSit`。
- v1.4.6：名字牌/表情气泡贴近头部——原 GL 名字中心 `p.y-80*p.s`、气泡 `p.y-96*p.s`，近处随 `p.s` 放大飘得极高（玩家截图太远）；人物头顶实际约在脚底投影 `p.y-55.5*p.s`（drawPeer/SPR.peer 头中心 48*s、半径 7.5*s），现名字牌中心 `p.y-55.5*p.s-h*.5-5`（紧贴头顶 5px），GL 表情贴在名字牌顶上方 4px（复用该玩家名字牌的 `nm.cy/nm.h`），2D 回退与 drawPeer 同步（`y-56*s-7`、`y-56*s-24`）；clamp 仍保留防贴脸出屏。
- v1.4.5：① 切视角不打断走路：`toggleView()` 不再清空 `tapTarget`，第一人称分支新增「走向 `tapTarget`」逻辑（无手动输入时朝目标前进并转向，到达 <8 或按 W/S/A/D、摇杆、坐下时取消）；自动走/按键行走在切换后保持。② 表情气泡：新增 `emoteRise(age)`（easeOut 2.8s 内仅上飘约 15px），GL/2D/俯视/自己气泡统一走它；气泡与名字牌位置 clamp 到屏幕内（顶部留 56px 避开 HUD，名字牌再让出 62px 给气泡）。③ 两人贴近看不到表情：peer `proj(...,8)`（原 46 会更早裁掉）、人物本体 `al=clamp((f-16)/55)` 渐隐，但名字/表情用独立 `nl=clamp((f-8)/10)*fade` 保留 alpha 并仍 push 进 `names`；2D 回退同步。
- v1.4.3：修复“路面与地面交错”——`groundH` 小溪右岸 `reach` 与深度预写 `ckRight` 原用 `gap-26`，伸进路面左侧约 30 单位（`pathX-26..pathX-56`），既拉低路左半地形，又让河岸深度网格与路面在左缘交错成绿色楔形/锯齿；统一改为 `gap-HALF-2`（止于路面左缘 `pathX-58`），与右侧 `creekCols` 早期口径一致。实测 z≈69027（里程 ~1919m）小溪最近路段，路缘恢复笔直干净。
- v1.4.2：性能优化（目标 60fps）——① 去掉 `.glass` / `#caption` 的 `backdrop-filter`（动态画布上的实时模糊在移动端极贵）与整屏 `#vig` CSS 叠层，改用不透明度更高的半透明底色；② WebGL 上下文 `antialias:false, preserveDrawingBuffer:false, powerPreference:"high-performance"`（拍照改为 `snapReq` 在下一次 `draw()` 同帧末尾 `snapNow()` 抓取）；③ 主循环**动态分辨率**：`ftAvg>19.2ms` 逐档降 `dprCap`、`<13.2ms` 连续两次升回，范围 `0.65~dprMax`（触屏 1.5 / 桌面 2）；④ `computeSil` 缓存相对地平线的 `silRel`，位置/朝向/眼高变化超阈值才重算；⑤ 俯视隐藏 `#gl` 层，`Path2D` 合并小草/野花/树影/树干（注意每个 ellipse 前 moveTo，否则子路径间会连成怪色块）；⑥ 天空已铺满整屏，去掉 `clearRect`。实测本机 SwiftShader：基准 18/21/15/7fps → 优化后 35/42/35/13fps（约 1.8~2x）；真实 GPU 上配合模糊移除与动态分辨率可稳 60。
- v1.4.1：① 溪流近景水面锯齿同因修复：深度预写关闭水下溪床，`creek` 也改只写两岸坡地（`CREEK_BANK_OFF` 左岸到 300、右岸到 `reach` 路缘前），与 `ckLeft/ckRight` 两列带；② 水不再限制移动：删除 `inWater` 挡路判断，小溪/湖泊可自由涉水穿越（`groundH` 河床比水面低 6）；大世界边缘改为硬空气墙：`|cam.x-pathX(cam.z)|>BOUND` 直接夹紧到 ±BOUND，撞墙提示“已经到世界边缘了…”，贴墙滑动不重复计步；③ README 增加“自由涉水”说明。
- v1.4.0：修复湖岸水面与草地互相锯齿遮挡——① `groundH` 的河/湖盆由宽高斯下凹改为与 `riverSurf` 精确对齐的 V 形剖面（中心深 6、±riverHalf 水边齐水面、岸外 0.38 坡抬升并渐隐接回丘陵，靠路一侧在路缘前收住；`hillsH()` 抽为基础丘陵函数，`riverSurf=hillsH(riverX,z)-4`，湖水位不变）；② WebGL 深度预写不再写水下河床/湖底，只写两岸外侧坡地（`BANK_OFF=[0,2.5,6,12,22,38,60,90,125,160]` 两列带），避免水面与水下地形深度插值打架；③ 水面宽度 `WATER_EDGE=.985` 略收 1.5%（GL、2D 回退、俯视统一），水边留极窄土岸；④ 清理 RIVER_F 旧采样。
- v1.3.9：① 修复“地平线橙黄色色块”：`drawSky()` 原来只 `fillRect(0,0,vw,horizon+12)`，当 `terrainClipPath()` 地形轮廓在远处低于 horizon+12 时会留出透明缝，透出 `body` 的 `#e8a97c` 底色；现天空渐变铺满整张画布（地平线以下延续 sky.hor），`body` 兜底底色改 `#1b2138`；② 新增 `lampLevel(clock)` 路灯亮灯强度：入夜（.78 起）渐亮、深夜全亮、清晨（.02 起）熄灯，替换 2D/GL/俯视光晕里的 `night`，避免天亮后地平线残留暖黄光晕。
- v1.3.8：① 天空层顺序改为 `drawSky→drawSun→drawClouds→drawMountains→drawBirds`，云改在太阳之后绘制，日落时云会从太阳前方半透明掠过并遮住太阳/光晕（原来云在太阳后面被太阳压住）；② 俯视夜灯光晕中心从灯杆顶 `(o.x, o.z+172*EO)` 移到伸向路面的灯头 `(o.x-o.side*22, o.z+172*EO)`，与俯视横臂灯头对齐。
- v1.3.7：修复路灯朝路（原来 `drawLamp` 灯臂按 `+o.side*26` 画成朝路外，实际路灯在 `pathX±105`、路面在 `-side` 方向）——灯臂改为朝路中心 `-o.side`；Sprite `lampL/lampR` 烘焙语义对应新方向，GL 与 2D 回退均按相机 `cs` 符号镜像（`dir=-o.side*(cs<0?-1:1)`），夜灯光晕同步挪到灯头实际位置 `p.x+dir*26*s`；俯视路灯新增朝路横臂与灯头。
- v1.3.6：路面纹理降对比（用户要求细节变淡、不抢景点）——`glRoadTex()` 石子 160→70、落叶 16→8、裂纹 10→5、树枝 6→3，所有阴影/亮面/叶脉/磨痕/土斑 alpha 约减半，石子/落叶尺寸缩小；俯视路面砂砾点同步减淡缩小。
- v1.3.5：丰富路面表现——新增 `glRoadTex()`（512×1024 程序化无缝土路纹理：砂砾、两条磨痕、土斑、细裂纹、落叶、枯枝、脏边），公路改走独立 `road` 桶（kind=5，带 UV、`TEXTURE_WRAP_T=REPEAT`）写深度绘制；俯视路面加入细小砂砾/落叶点；README 演示图同步更新为 v1.3.5 纹理路面。
- v1.3.4：出发界面（#veil）增加当前版本号显示（`#veilVer`，由 `VER` 动态写入）；修正出发界面手机操作说明（摇杆左右=平移、拖动可上下左右看）。
- v1.3.3：① 公路改为在 GL 深度层里绘制（`pushPoly` 颜色 + 写深度，颜色/雾与 2D `drawRoad` 一致），GL 模式下不再走 2D `drawRoad` 的地形轮廓裁剪与 `terrainOcc` 半透明淡出，修复“背景盖住/截断路面”；② 第一人称操作：`A/D`、方向键、摇杆左右改为平移（strafe），视角转向完全交给拖动；新增 `cam.pitch`，拖动画面上下可抬头/低头（`horizon = vh*.47 + bobY + tan(pitch)*focal`，俯仰限制约 ±42% 屏高对应的角度），自动走松手后 yaw/pitch 一起回正，切俯视重置 pitch。

## 7. 已知问题 / 待办

1. 河湖水面：`riverSurf=hillsH(riverX,z)-4`，地形 V 形湖盆与岸线对齐；小溪 `creekSurf` 单调下降（v1.4.1 已解决）。
2. 地形深度预写只覆盖溪谷走廊、河岸走廊、河流走廊（公路已改为 GL 实体）；远处其他山丘靠 `terrainOcc` 软剔除；若出现 GL 物体/水面穿山，可扩大深度带或改用完整地形网格。
3. `publish/` 与权威源码是两份拷贝，改完一定要同步（容易忘）。
4. 表情依赖系统 emoji 字体（沙箱无 emoji 字体会显示 tofu，真机正常）。
5. 第一人称 `A/D`/摇杆左右=平移，视角只靠拖动（yaw 惯性、pitch 直接跟手）；不要再加回“左右输入转向”。

## 8. 给下一个 AI 的起手式

1. 读 `README.md`、本文件、`sunset-walk-lite/index.html` 顶部注释与 `draw()`。
2. 先跑一次页面，确认 `window.__gl().ok === true`、版本号、无报错。
3. 改代码 → 两处递增版本号 → 抽脚本 `node --check` → Xvfb+Chrome 截图自测 → 同步 `publish/` → 发布线上 → `git add/commit/push origin main`（HTTPS）。
