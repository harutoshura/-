# 五子棋在线对弈系统——客户端设计文档（client.md）

> 本文档依据 [requirements-client.md](./requirements-client.md) 与 [server.md](./server.md) 编写，规定四个独立客户端的架构、模块、数据模型、核心流程与 REJECT 分发实现。客户端与服务器之间遵循 GWP-v1 线传协议（见 server.md 第 5 章），本文不重复协议定义，仅引用消息编号与字段名。

## 介绍

### 设计目标

1. 交付 `clients/client-l0/`…`clients/client-l3/` 四个**相互独立、各自自包含**的客户端程序；每个客户端固定一个协议层级与版本号，运行期不可切换。
2. 每个客户端实现 L0–LN 全部功能（高层级向下包含），内部按统一分层架构组织代码。
3. 棋盘以 HTML5 Canvas 2D 渲染，落子坐标准确、视觉清晰；全部逻辑为原生 ES6+ JavaScript，无框架、无构建工具链、无外部 CDN。
4. REJECT 机制严格按 GWP-v1 层级×消息准入矩阵（server.md §5.11）实现：超出自身层级的入站消息立即回 `REJECT`，自身不崩溃、不卡死。
5. 四个客户端允许开发期共享同源公共模块源码，但发布时各自为物理副本，目录间无运行时引用。

### 技术选型

| 方面 | 选型 | 理由 |
|---|---|---|
| 页面结构 | HTML5 语义化标签 + CSS3 | 零依赖、语义清晰、响应式 |
| 棋盘渲染 | HTML5 Canvas 2D API | 逐帧绘制、坐标精确、质感可控 |
| 逻辑语言 | 原生 JavaScript ES6+（`class`/`module`） | 无框架、无构建链、浏览器原生支持 |
| 网络通信 | 浏览器原生 `WebSocket` API | 与 GWP-v1 文本帧一致 |
| 模块组织 | ES6 `import/export`（开发期）；发布为单目录自包含 | 开发期复用、发布时物理独立 |
| 移动适配（L3+） | CSS Media Query + Touch Events | 不引入 UI 框架 |
| 音效（L3+） | Web Audio API（`AudioContext`） | 浏览器原生、不自动播放 |

### 目录结构（单个客户端内部）

每个 `client-lN/` 目录结构完全一致，仅代码内容（能力表、功能模块）随层级递增：

```
clients/
├─ client-l0/                    # 仅 L0
│  ├─ index.html                 # 页面入口
│  ├─ css/
│  │  └─ style.css              # 全部样式（含 L0 基础 + 主题）
│  ├─ js/
│  │  ├─ main.js                 # 启动入口：创建 App 实例
│  │  ├─ config.js               # 本客户端常量（clientVersion、supportedLevel）
│  │  ├─ net/
│  │  │  └─ ws.js                # WebSocket 连接管理、心跳、重连
│  │  ├─ protocol/
│  │  │  ├─ envelope.js          # 信封解析/构造（GWP-v1 对齐）
│  │  │  ├─ messages.js          # 本层级消息字典（type → handler 映射）
│  │  │  └─ capability.js        # 层级能力表（支持/不支持判定 → REJECT）
│  │  ├─ game/
│  │  │  ├─ board.js             # 本地棋盘状态（镜像服务器权威）
│  │  │  └── clock.js            # 本地计时显示（平滑倒计时）
│  │  ├─ render/
│  │  │  └─ canvas.js            # Canvas 棋盘绘制引擎
│  │  └─ ui/
│  │     └─ state.js             # 界面状态机（大厅/匹配中/对局/终局/断线）
│  └─ assets/                    # 棋子图片/音效（如有）
├─ client-l1/                    # L0 + L1（增加协商模块）
│  └─ … 同构，增加 js/game/negotiate.js、js/ui/negotiate-ui.js
├─ client-l2/                    # L0–L2（增加房间/聊天/旁观）
│  └─ … 增加 js/game/room.js、js/ui/chat-ui.js、js/ui/spectate-ui.js
└─ client-l3/                    # L0–L3（增加专业计时/棋谱/重连/皮肤/移动端）
   └─ … 增加 js/game/proclock.js、js/game/replay.js、js/ui/settings-ui.js、js/ui/reconnect-ui.js
```

## 系统架构

### 四客户端分层关系

```
client-l0  ─── L0 核心(15条消息) ──────────────────────────────┐
client-l1  ─── L0 + L1 协商(11条) ────────────────────────────┐│
client-l2  ─── L0 + L1 + L2 房间/聊天/旁观(11条) ────────────┐││
client-l3  ─── L0 + L1 + L2 + L3 专业组(6条，共43条) ───────┐│││
                                                          ↓↓↓↓
                                                   GWP-v1 WebSocket
                                                          ↓
                                                    服务器（全层级）
```

### 单客户端内部架构（分层）

```
┌─────────────────────────────────────────────────────────────┐
│                        index.html                            │
│  ┌──────────────────────────────────────────────────────┐    │
│  │                    main.js (App)                      │    │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────────┐        │    │
│  │  │ UI 状态机  │  │ Canvas   │  │  本地棋盘     │        │    │
│  │  │ state.js │  │ 渲染引擎   │  │  board.js    │        │    │
│  │  └────┬─────┘  └────┬─────┘  └──────┬───────┘        │    │
│  │       │             │                │                │    │
│  │       ▼             ▼                ▼                │    │
│  │  ┌──────────────────────────────────────────────┐     │    │
│  │  │            协议层 protocol/                   │     │    │
│  │  │  envelope.js → capability.js → messages.js   │     │    │
│  │  │  (信封解析)  (层级判定/REJECT)  (消息分发)      │     │    │
│  │  └──────────────────────┬───────────────────────┘     │    │
│  │                          ▼                             │    │
│  │  ┌──────────────────────────────────────────────┐     │    │
│  │  │            网络层 net/ws.js                  │     │    │
│  │  │  WebSocket 连接 · 心跳 · 重连 · 帧收发         │     │    │
│  │  └──────────────────────────────────────────────┘     │    │
│  └──────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘
         ↕ GWP-v1 文本帧（JSON）
┌─────────────────────────────────────────────────────────────┐
│                    服务器 (server/)                          │
└─────────────────────────────────────────────────────────────┘
```

### 关键架构原则

- **单一消息入口**：所有入站帧经 `envelope.js` 解析 → `capability.js` 层级判定 → `messages.js` 分发；UI 模块不直接处理原始帧。
- **服务器权威**：本地 `board.js` 仅镜像服务器广播状态；一切棋局事实以服务器 `MOVE`/`GAME_END`/快照为准。
- **REJECT 集中产生**：`capability.js` 维护本客户端的能力表（固定层级），不支持的消息类型在此统一拦截并构造 `REJECT`。
- **目录自包含**：发布时每个 `client-lN/` 是物理独立目录，不跨目录引用；开发期可从共享源码模板生成。

## 模块设计

### 模块 1：客户端常量 `config.js`

每个客户端在交付时固化以下常量：

| 字段 | client-l0 | client-l1 | client-l2 | client-l3 |
|---|---|---|---|---|
| `CLIENT_VERSION` | `"1.0.0"` | `"1.1.0"` | `"1.2.0"` | `"1.3.0"` |
| `SUPPORTED_LEVEL` | `"L0"` | `"L1"` | `"L2"` | `"L3"` |
| `LEVEL_NUMBER` | `0` | `1` | `2` | `3` |

此外含默认服务器地址 `DEFAULT_WS_URL = "ws://localhost:8080/ws"`、本地存储键名前缀等。

### 模块 2：网络层 `net/ws.js`

**职责**：WebSocket 连接生命周期管理、帧收发、心跳探活、重连。

- `connect(url)`：建立 `WebSocket(url)`；绑定 `onopen`/`onmessage`/`onclose`/`onerror`。
- `send(msg)`：将对象 JSON.stringify 后发送；帧大小超 8192 字节时截断并警告（不应发生）。
- 心跳：收到服务器 `PING`（msg #3）立即回 `PONG`（msg #4）；约定无消息周期后主动发 `PING` 探活。
- `onMessage` 回调：将原始帧交给协议层 `envelope.parse()`，不自行解释业务。
- 断线处理：
  - client-l0…l2：标记断线 → 锁定棋盘 → 展示重连按钮（全新会话）。
  - client-l3：进入宽限重连流程（见模块 9）。
- `beforeunload`：页面关闭/刷新时主动 `ws.close()`。

### 模块 3：协议层 `protocol/`

#### 3.1 `envelope.js` — 信封解析与构造

- `parse(rawData)` → `{ok:true, msg}` 或 `{ok:false, reason}`：
  - `JSON.parse` 失败 → `{ok:false, reason:"invalid_json"}` → 丢弃帧，记控制台警告（需求 4 标准第 6 条）。
  - 缺少 `type` 字段 → `{ok:false, reason:"missing_type"}` → 同上丢弃。
  - 成功 → 交给 `capability.js`。
- `build(type, payload, {refMsgId})`：构造出站帧；C→S 消息必含 `msgId`（连接内唯一自增整数或 UUID）；`PING`/`PONG` 豁免 `msgId`。

#### 3.2 `capability.js` — 层级能力表与 REJECT 产生

**核心数据结构**：`SUPPORTED_TYPES` — 一个 `Set<string>`，收录本客户端层级及以下全部消息 `type` 字面值。

| 客户端 | 支持的消息组（GWP-v1 消息编号） |
|---|---|
| client-l0 | (1)–(15) 核心组 |
| client-l1 | (1)–(26) 核心 + 协商组 |
| client-l2 | (1)–(37) 核心 + 协商 + 房间/聊天/旁观组 |
| client-l3 | (1)–(43) 上述 + 专业组 |

> `PING`/`PONG`/`ERROR`/`REJECT` 对所有层级永远有效，绝不可对其回 `REJECT`（GWP-v1 §5.11）。

**判定与分发流程**：

```
入站帧 → envelope.parse()
  ├─ 解析失败 → 丢弃，console.warn，return
  ├─ 解析成功 → capability.isSupported(msg.type)?
  │    ├─ 不支持 → 构造 REJECT{type, refMsgId, reason:"UNSUPPORTED_FEATURE", clientVersion, supportedLevel}
  │    │           ws.send(rejectMsg) → return（不传入棋局逻辑）
  │    └─ 支持 → messages.dispatch(msg) → 路由到对应 handler
  └─ 未知附加字段但 type 已知且受支持 → 忽略未知字段，正常处理（前向兼容）
```

#### 3.3 `messages.js` — 消息字典与分发

- `TYPE_HANDLERS`：`Map<string, Function>`，将 `type` 映射到具体处理函数。
- 每个 handler 接收 `(msg, context)`，其中 `context` 含 `{ws, board, clock, uiState, negotiation, ...}`。
- handler 职责：更新本地状态 → 触发 UI 刷新或 Canvas 重绘 → 必要时发送出站消息。
- 未知 `type`（即使通过了能力表但因 bug 未注册 handler）→ 记警告日志，静默丢弃（不回 REJECT，因为能力表已放行说明应支持）。

### 模块 4：本地棋盘 `game/board.js`

**职责**：维护本地棋盘镜像，供 Canvas 渲染。

| 字段 | 类型 | 说明 |
|---|---|---|
| `grid` | `Uint8Array(225)` | 0=空 1=黑 2=白；与服务器 board.js 一致 |
| `lastMove` | `{x,y}\|null` | 最后一手坐标（红色标记用） |
| `seq` | `number` | 已落子手数 |
| `myColor` | `"black"/"white"/null` | 服务器分配的己方颜色 |
| `turnColor` | `"black"/"white"/null` | 当前行棋方 |
| `winLine` | `Array<{x,y}>\|null` | 终局获胜连珠坐标（高亮用） |
| `gameOver` | `boolean` | 对局是否已终局 |

- `applyMove(x, y, color)`：落子到 `grid`，更新 `lastMove`/`seq`/`turnColor`。
- `applySnapshot(snapshot)`：从 `BoardSnapshot`（GWP-v1 §5.4）全量覆盖 `grid`，用于悔棋/重连恢复。
- `isCellEmpty(x, y)`：本地预检（落子前用）。
- `reset()`：回到空盘。
- **不负责**胜负判定（以服务器 `GAME_END` 为准）；不负责禁手判定（以服务器为准）。

### 模块 5：本地计时 `game/clock.js`

**职责**：基于服务器广播的剩余时间做本地平滑倒计时显示。

| 字段 | 类型 | 说明 |
|---|---|---|
| `blackLeft` | `number` | 黑方剩余毫秒（来自服务器广播） |
| `whiteLeft` | `number` | 白方剩余毫秒 |
| `turnColor` | `"black"/"white"/null` | 当前行棋方 |
| `lastSyncTs` | `number` | 最近一次服务器同步的本地时间戳 |
| `running` | `boolean` | 是否正在倒计时 |

- `sync(blackLeft, whiteLeft, turnColor)`：收到 `GAME_START` 或 `MOVE` 时调用，校正本地基准。
- `tick()`：每秒（或 `requestAnimationFrame`）调用；行棋方时间递减，非行棋方冻结；低于 30 秒触发警示色回调。
- `stop()`：终局/断线时停止。
- **专业计时扩展**（client-l3+）：`ProClock` 子类增加 `mainLeft`/`byoyomiLeft`/`byoyomiPeriods` 字段与读秒倒计时逻辑。

### 模块 6：Canvas 渲染 `render/canvas.js`

**职责**：绘制 15×15 棋盘、棋子、标记、预览。

- `draw(board, options)`：主绘制函数：
  1. 计算棋盘像素尺寸（保持正方形，桌面 ≥ 450px）。
  2. 绘制纵横网格线（15 条 × 15 条）、加粗外边框。
  3. 绘制 5 个标准星位（天元 + 四角星位）。
  4. 遍历 `board.grid` 绘制已落棋子（黑白渐变高光 + 阴影）。
  5. 绘制 `board.lastMove` 红色标记。
  6. 若 `board.winLine` 非空，高亮获胜连珠五子。
- `drawPreview(x, y, color)`：鼠标悬停时半透明棋子预览。
- `clearPreview()`：移除预览。
- `resize()`：窗口尺寸变化时等比重绘。
- **坐标映射**：鼠标像素坐标 → 最近交叉点 `(x, y)`（0–14 整数）；超出吸附范围返回 `null`。
- **皮肤切换**（client-l3+）：`setSkin(name)` 切换颜色主题（木纹/素雅等）。

### 模块 7：界面状态机 `ui/state.js`

**职责**：管理大厅 ↔ 匹配中 ↔ 对局 ↔ 终局 ↔ 断线之间的界面切换。

```
         ┌──────┐  连接成功   ┌──────┐  开始匹配   ┌──────┐
  初始 → │ 大厅  │ ─────────→ │ 已连接 │ ─────────→ │匹配中 │
         │      │             │ (IDLE)│             │      │
         └──┬───┘             └──┬───┘             └──┬───┘
            │                    │                     │
            │ 断线               │ GAME_START          │ 取消/超时
            ▼                    ▼                     ▼
         ┌──────┐          ┌──────┐               ┌──────┐
         │ 断线  │          │ 对局  │ ←───────── │ 大厅  │
         │      │          │(PLAY)│   GAME_END   │(IDLE) │
         └──┬───┘          └──┬───┘             └──────┘
            │ 重连             │ GAME_END
            ▼                  ▼
         ┌──────┐          ┌──────┐
         │ 大厅  │          │ 终局  │
         │(IDLE) │          │(OVER)│
         └──────┘          └──┬───┘
                              │ 返回大厅
                              ▼
                          ┌──────┐
                          │ 大厅  │
                          └──────┘
```

每个状态对应一组 DOM 元素的显示/隐藏、按钮启用/禁用规则。状态切换时同步通知 Canvas、clock、protocol 等模块。

### 模块 8：协商管理 `game/negotiate.js`（client-l1+）

**职责**：悔棋/求和/再来一局的状态管理。

| 字段 | 类型 | 说明 |
|---|---|---|
| `pending` | `object\|null` | `{kind:"undo"/"draw"/"rematch", isProposer:boolean, expireAt:number}` |
| `timer` | `number\|null` | 15 秒超时定时器 ID |

- `propose(kind)`：发送请求消息（`UNDO_REQ`/`DRAW_REQ`/`REMATCH_REQ`），进入等待态。
- `cancel(kind)`：发送撤回消息（`UNDO_CANCEL`/`DRAW_CANCEL`/`REMATCH_CANCEL`），退出等待态。
- `receive(kind, fromOpponent)`：收到对手请求 → 弹出同意/拒绝选择 → 发送 `*_REPLY`。
- `onReply(accepted)`：收到对手应答 → 同意则执行对应操作（悔棋重绘/和棋终局/重开对局）；拒绝则恢复按钮。
- `onClosed(result)`：收到 `NEGOTIATE_CLOSED` → 恢复按钮，toast 提示结果。
- `clearExpired()`：15 秒超时 → 默认拒绝。
- client-l0 无此模块；收到 L1 消息一律由 capability.js 回 `REJECT`。

### 模块 9：重连恢复 `ui/reconnect-ui.js`（client-l3+）

**职责**：L3 宽限重连的用户交互。

- 断线时检测是否在对局中且服务器支持宽限重连（依据 `GAME_START` 中是否包含 `reconnectGraceMs` 字段）。
- 展示「断线重连中（剩余 N 秒）」倒计时覆盖层。
- 自动使用原会话凭据（`sessionId` + 重连 token）尝试重连。
- 收到 `RESUME_STATE`（msg #42）后：调用 `board.applySnapshot()` 恢复棋盘、恢复计时、恢复协商状态、解除锁定。
- 宽限耗尽 → 按终局展示（服务器已判 `timeout`/`opponent_left`）。
- client-l0…l2：无此模块；断线后为全新会话。

### 模块 10：房间与聊天 `game/room.js` + `ui/chat-ui.js`（client-l2+）

- `room.js`：管理房间号输入、房间列表请求与渲染、房间创建/加入/取消的状态。
- `chat-ui.js`：聊天面板（消息列表 + 输入框）；发送 `CHAT`（msg #33），单条 ≤ 200 字符；收到 `PEER_UNSUPPORTED` 时提示「对手版本不支持聊天」并禁用聊天输入。
- client-l0/l1 无此模块。

### 模块 11：旁观 `ui/spectate-ui.js`（client-l2+）

- 旁观加入：发送 `SPECTATE_JOIN`（msg #34）→ 收到 `SPECTATE_STATE`（msg #35）完整快照 → 一次性渲染。
- 旁观模式：棋盘只读，永不接受落子输入；持续跟随 `MOVE` 广播更新棋盘。
- 展示旁观人数与「退出旁观」按钮。
- 收到 `SPECTATOR_EVENT`（msg #37）时刷新旁观人数（对弈者视角）。

### 模块 12：棋谱回放 `game/replay.js`（client-l3+）

**职责**：终局后棋谱逐步回放。

| 字段 | 类型 | 说明 |
|---|---|---|
| `record` | `GameRecord\|null` | 来自 `RECORD`（msg #40） |
| `cursor` | `number` | 当前回放手数索引 |
| `playing` | `boolean` | 是否自动播放 |
| `speed` | `number` | 自动播放速度（毫秒/步） |

- `load(record)`：收到棋谱后初始化回放面板。
- `stepForward()`/`stepBackward()`：单步前进/后退。
- `jumpTo(seq)`：跳到指定手数。
- `play()`/`pause()`：自动播放开关。
- 回放期间界面明确标注「回放模式」，与实时对局区分。

### 模块 13：设置与移动端 `ui/settings-ui.js`（client-l3+）

- 皮肤切换：`canvas.setSkin(name)`，至少 2 套（木纹/素雅）。
- 音效开关：落子音、终局提示音，使用 `AudioContext`（用户交互后才能播放，不自动播放）。
- 移动端响应式：视口 < 768px 时棋盘等比缩放、触控点选落子、控件触控区域 ≥ 40×40px、面板可折叠。

## 数据设计

### 客户端运行时状态对象 `AppState`

| 字段 | 类型 | 说明 |
|---|---|---|
| `connected` | `boolean` | WebSocket 是否已连接并握手 |
| `sessionId` | `string\|null` | 服务器分配的会话 ID |
| `serverVersion` | `string\|null` | 服务器版本号 |
| `heartbeatMs` | `number` | 心跳周期（来自 `HELLO_ACK`） |
| `uiState` | `enum` | `LOBBY / CONNECTING / IDLE / QUEUING / PLAYING / GAME_OVER / DISCONNECTED / RECONNECTING / SPECTATING` |
| `roomId` | `string\|null` | 当前房间 ID |
| `myColor` | `"black"/"white"/null` | 己方颜色 |
| `opponentVersion` | `string\|null` | 对手版本号 |
| `opponentNickname` | `string\|null` | 对手昵称 |
| `nickname` | `string` | 本端昵称（L1+ 可编辑） |
| `spectatorCount` | `number` | 当前旁观人数（L2+） |

### 本地存储 `localStorage`（跨会话持久）

| 键 | 客户端 | 说明 |
|---|---|---|
| `gomoku.lastServer` | 全部 | 上次连接的服务器地址（重连时自动回填） |
| `gomoku.nickname` | client-l1+ | 上次使用的昵称 |
| `gomoku.skin` | client-l3+ | 上次选择的棋盘皮肤 |
| `gomoku.soundEnabled` | client-l3+ | 音效开关状态 |

## 核心流程

### 1. 连接与握手流程

```
用户输入地址 → ws.connect(url)
  → onopen → 发送 HELLO{clientVersion, supportedLevel, [nickname]}
  → 收到 HELLO_ACK{sessionId, serverVersion, heartbeatMs, baseTimeMs}
    → uiState = IDLE，展示已连接
  → 收到 ERROR{code:BAD_HANDSHAKE}
    → 提示原因，回到 LOBBY
```

### 2. 匹配与开局流程

```
点击「开始匹配」 → 发送 QUEUE_JOIN → uiState = QUEUING
  → 收到 GAME_START{roomId, myColor, opponent{version,[nickname]}, baseTimeMs, ...}
    → board.reset(); board.myColor = myColor
    → clock.sync(blackLeft, whiteLeft, turnColor)
    → uiState = PLAYING，切换到对局界面
  → 点击「取消匹配」 → 发送 QUEUE_LEAVE → 收到 QUEUE_LEFT → uiState = IDLE
```

### 3. 落子交互流程

```
轮到己方 + 点击棋盘 → canvas.pixelToGrid(e) → (x,y)
  → board.isCellEmpty(x,y)?
    ├─ 空 → 发送 MOVE_REQ{msgId, x, y}
    │         → 输入锁定（等待服务器广播）
    │         → 收到 MOVE{seq, x, y, color, blackLeft, whiteLeft, turnColor}
    │              → board.applyMove(x,y,color)
    │              → clock.sync(...)
    │              → 解除锁定（若下一轮为己方）
    │         → 收到 ERROR{code:NOT_YOUR_TURN/CELL_OCCUPIED/OUT_OF_BOARD/...}
    │              → 解除锁定，toast 提示原因
    └─ 已占 → 忽略点击
```

### 4. REJECT 产生流程（核心）

```
入站帧 → envelope.parse()
  ├─ JSON 解析失败 → 丢弃，console.warn → return
  └─ 解析成功 → capability.isSupported(type)?
       ├─ 不支持 → 构造 REJECT{
       │              type: 被拒消息 type,
       │              refMsgId: 被拒消息 msgId,
       │              reason: "UNSUPPORTED_FEATURE",
       │              clientVersion: config.CLIENT_VERSION,
       │              supportedLevel: config.SUPPORTED_LEVEL
       │            }
       │            → ws.send(rejectMsg) → return（不传入棋局逻辑）
       └─ 支持 → messages.dispatch(msg) → handler 处理
```

### 5. 协商流程（client-l1+，以悔棋为例）

```
己方点击「悔棋」 → negotiate.propose("undo") → 发送 UNDO_REQ{msgId}
  → uiState 按钮显示「等待对方回应…」+「撤回请求」
  → 收到 UNDO_REPLY{accepted:true} → 收到 UNDO_APPLY{snapshot, turnColor, blackLeft, whiteLeft}
       → board.applySnapshot(snapshot)
       → clock.sync(...)
       → 恢复按钮
  → 收到 UNDO_REPLY{accepted:false} → toast「对手拒绝了悔棋」 → 恢复按钮
  → 收到 NEGOTIATE_CLOSED{result:"unsupported"} → toast「对手版本不支持悔棋」 → 恢复按钮
  → 15秒超时 → 默认拒绝 → 恢复按钮
  → 对手发来 UNDO_REQ → 弹出同意/拒绝选择 → 发送 UNDO_REPLY
```

### 6. 断线与重连流程

```
WebSocket onclose/onerror
  ├─ client-l0…l2：
  │    → uiState = DISCONNECTED
  │    → 锁定棋盘，覆盖「与服务器断开…」
  │    → 展示「重新连接」按钮（自动回填地址）
  │    → 重连 = 全新会话（HELLO 从头开始）
  └─ client-l3（对局中断线 + 服务器支持宽限）：
       → uiState = RECONNECTING
       → 展示「断线重连中（剩余 N 秒）」倒计时
       → 自动重连 → HELLO（含原 sessionId + 重连 token）
       → 收到 RESUME_STATE{boardSnapshot, seq, turnColor, clockState, [negotiation]}
            → board.applySnapshot(boardSnapshot)
            → clock.sync(...)
            → 恢复协商状态
            → uiState = PLAYING，解除锁定
       → 收到 RECONNECT_DONE（对在线方通知）
       → 宽限耗尽 → uiState = DISCONNECTED → 按终局展示
```

### 7. 终局处理流程

```
收到 GAME_END{status, winnerColor, reason, [winLine], [forbiddenType], [violatorColor]}
  → clock.stop()
  → board.gameOver = true; board.winLine = winLine
  → canvas.draw(board)（高亮获胜连珠）
  → uiState = GAME_OVER
  → 展示结果文案（你赢了/你输了/平局 + 原因）
  → 展示「返回大厅」按钮
  → client-l1+ 额外展示「再来一局」按钮
  → client-l3+ 若有棋谱 → 加载回放面板
```

### 8. 房间流程（client-l2+）

```
点击「创建房间」 → 输入房间号 → 发送 ROOM_CREATE{roomNo}
  → 收到 ROOM_CREATED → 进入房间等待界面
  → 第二人加入 → 收到 GAME_START → 切换到对局

点击「加入房间」 → 输入房间号 → 发送 ROOM_JOIN{roomNo}
  → 收到 GAME_START → 切换到对局
  → 收到 ERROR{code:VERSION_MISMATCH} → toast 提示

点击「房间列表」 → 发送 ROOM_LIST_REQ → 收到 ROOM_LIST → 渲染列表
```

## 各层级客户端能力对照表

| 能力模块 | client-l0 | client-l1 | client-l2 | client-l3 |
|---|---|---|---|---|
| 连接/握手/心跳 | ✅ | ✅ | ✅ | ✅ |
| 匹配/落子/认输/终局 | ✅ | ✅ | ✅ | ✅ |
| REJECT 产生 | ✅ | ✅ | ✅ | ✅ |
| 断线状态+重连入口 | ✅(全新会话) | ✅(全新会话) | ✅(全新会话) | ✅(宽限重连) |
| 昵称设置 | ❌ | ✅ | ✅ | ✅ |
| 悔棋/求和/再来一局 | ❌ | ✅ | ✅ | ✅ |
| 房间创建/加入/列表 | ❌ | ❌ | ✅ | ✅ |
| 聊天 | ❌ | ❌ | ✅ | ✅ |
| 旁观 | ❌ | ❌ | ✅ | ✅ |
| 专业计时(局时+读秒) | ❌ | ❌ | ❌ | ✅ |
| 棋谱回放 | ❌ | ❌ | ❌ | ✅ |
| 禁手标识展示 | ❌ | ❌ | ❌ | ✅ |
| 皮肤切换/音效 | ❌ | ❌ | ❌ | ✅ |
| 移动端触控适配 | ❌ | ❌ | ❌ | ✅ |

> ❌ 表示该客户端不渲染对应功能入口，且收到对应层级的入站消息时由 `capability.js` 自动回 `REJECT`。

## Toast 与错误反馈设计

| 场景 | 触发 | 提示文案示例 |
|---|---|---|
| 落子错误 | `ERROR(NOT_YOUR_TURN)` | 「还没轮到你」 |
| 落子错误 | `ERROR(CELL_OCCUPIED)` | 「该位置已有棋子」 |
| 落子错误 | `ERROR(OUT_OF_BOARD)` | 「超出棋盘范围」 |
| 匹配错误 | `ERROR(ALREADY_IN_QUEUE)` | 「已在匹配队列中」 |
| 房间错误 | `ERROR(VERSION_MISMATCH)` | 「版本不匹配，无法加入」 |
| 对方不支持 | `ERROR(PEER_UNSUPPORTED)` | 「对手版本不支持该功能」 |
| 协商被拒 | `NEGOTIATE_CLOSED` | 「对手拒绝了悔棋」/「对手版本不支持」 |
| 求和成功 | `GAME_END(draw_agreed)` | 「双方同意和棋」 |
| 认输 | `GAME_END(resign)` | 「你认输了」/「对手认输，你获胜」 |
| 超时 | `GAME_END(timeout)` | 「对方超时，你获胜」/「你超时告负」 |
| 对手离开 | `GAME_END(opponent_left)` | 「对手已离开，你获胜」 |
| 协议违规 | `GAME_END(protocol_violation)` | 「你因协议违规被判负」/「对手协议违规，你获胜」 |
| 禁手 | `GAME_END(forbidden_move)` | 「黑方禁手：{forbiddenType}」 |

Toast 默认 3 秒自动消失，不阻塞棋盘点击。

## 非功能与可靠性设计

1. **性能**：Canvas 重绘仅在状态变化时触发（落子/终局/皮肤切换/resize）；倒计时用 `requestAnimationFrame` 或 1 秒 `setInterval`，主线程不阻塞。
2. **异常容错**：所有 handler 包裹 try/catch；异常路径有用户可见 toast 而非静默失败；控制台无 error（网络正常时）。
3. **前向兼容**：收到已知 `type` 但含未知附加字段时忽略未知字段正常处理（需求 4 标准第 3 条）。
4. **自包含**：四个客户端目录各自满足「无外部依赖」约束；开发期共享源码通过构建脚本复制为物理副本。
5. **浏览器兼容**：Chrome / Edge / Firefox 最新两个大版本桌面浏览器（L3+ 额外支持移动端）。
6. **页面生命周期**：`beforeunload` 事件中主动 `ws.close()`，便于服务器立即清理会话。

---

## 评审结论（已确认）

1. 四个独立客户端、各自固定版本号、无层级切换控件——**已确认**。
2. 单客户端内部分层：网络层 → 协议层（信封解析 → 能力表/REJECT → 消息分发）→ 棋局逻辑 → Canvas 渲染 → 界面状态机——**已确认**。
3. REJECT 在 `capability.js` 集中产生，UI 模块不直接处理原始帧——**已确认**。
4. 本地棋盘仅镜像服务器权威，不做本地胜负/禁手判定——**已确认**。
5. 开发期共享源码、发布时物理副本自包含——**已确认**。
6. L3 宽限重连仅 client-l3 实现；L0–L2 断线为全新会话——**已确认**。
7. 各层级客户端按能力对照表实现功能入口与 REJECT 分发——**已确认**。
