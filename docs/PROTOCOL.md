# 连珠 · HTTP / SSE 协议（GWP-HTTP v1）

> 这是本项目实际使用的协议，不是 `client.md` 中的 WebSocket GWP-v1。
> 客户端与服务端同源部署；所有通信都是 HTTP/1.1 请求与 HTTP 响应，不使用 WebSocket。

## 1. 基础

- Base URL：`http://<host>:<port>`
- 请求/响应体：JSON（`Content-Type: application/json`）
- 实时事件：`text/event-stream`（SSE）
- 兜底：`GET /api/poll`（长轮询）
- 时间：毫秒整数
- 颜色：`"black"` / `"white"`
- 坐标：`x` 0–14（左到右），`y` 0–14（上到下）

## 2. 认证与会话

### POST /api/hello

创建会话。

```json
{
  "nickname": "棋友1234",
  "clientVersion": "1.3.1",
  "supportedLevel": "L3"
}
```

响应：

```json
{
  "ok": true,
  "token": "会话 token",
  "session": { "id": "abc123", "nickname": "棋友1234", "level": "L3" },
  "state": { "...": "完整会话快照，见 §6" }
}
```

- 客户端把 `token` 存 `sessionStorage`。
- 同一浏览器两个标签页各自独立会话，可以互相对战。
- 昵称 1–24 字符；控制字符会被清洗。

### 认证方式

除 `/api/hello`、`/api/health`、`/api/events` 外，所有 API 需要：

```http
Authorization: Bearer <token>
```

- `/api/events` 使用短时 ticket（`POST /api/stream-ticket` 获取），因为浏览器 `EventSource` 不能自定义请求头。
- `/api/poll` 使用 Bearer token。

### GET /api/session

刷新/重开后恢复会话：

```json
{ "ok": true, "state": { "...": "完整会话快照" } }
```

401 表示 token 已失效，应清理 token 并重新 `hello`。

### POST /api/stream-ticket

```json
{ "ok": true, "ticket": "短时票据", "expiresAt": 1797000000000 }
```

ticket 有效 120 秒，可复用；SSE 断线后客户端重新获取 ticket。

## 3. 实时事件

### GET /api/events?ticket=...&after=...

响应：

```http
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
X-Accel-Buffering: no
```

```text
retry: 3000

id: 42
event: game.move
data: {"seq":4,"turn":"white","move":{"x":7,"y":7,"color":"black"}}

event: hb
data: {"serverNow":1797000000000}
```

- 只有业务事件带 `id`；`hb`、`ready`、`session.replaced` 不带 `id`。
- 事件 id 按会话单调递增。
- 客户端断线重连时带 `after=<最后 id>` 或 `Last-Event-ID`。
- 服务端每会话保留最近 500 条事件：
  - 若 `after` 在缓冲范围内，回放缺失事件；
  - 若缺口过大，直接发 `session.state` 全量快照；
  - 再发 `ready`：`{ "eventId": 42, "serverNow": ... }`。
- 服务端每 10 秒发 `hb`；客户端 25 秒无消息视为断线。

### GET /api/poll?after=N

SSE 不可用时的长轮询。与 SSE 共用同一事件序列。

```json
{
  "ok": true,
  "events": [
    { "id": 43, "type": "game.clock", "data": { "...": "..." }, "ts": 1797000000000 }
  ],
  "lastEventId": 43,
  "serverNow": 1797000000000
}
```

没有事件时请求会挂起最多 20 秒，然后返回空 `events`。

缺口过大时：

```json
{
  "ok": true,
  "resync": true,
  "state": { "...": "完整会话快照" },
  "lastEventId": 97,
  "serverNow": 1797000000000
}
```

### POST /api/ping

```json
{ "ok": true, "serverNow": 1797000000000, "eventId": 42, "online": true }
```

用于在线状态保活与时间校准。

## 4. 指令

### POST /api/command

```json
{
  "cmdId": "uuid",
  "type": "game.move",
  "data": { "x": 7, "y": 7 }
}
```

成功：

```json
{ "ok": true, "result": { "...": "..." }, "serverNow": 1797000000000 }
```

失败：

```json
{
  "ok": false,
  "error": { "code": "NOT_YOUR_TURN", "message": "还没轮到你" },
  "serverNow": 1797000000000
}
```

- `cmdId` 由客户端生成；服务端缓存最近 50 条结果，网络重试不会重复落子。
- 每会话最多 60 条指令 / 10 秒。

### 指令表

| type | data | 说明 |
|---|---|---|
| `queue.join` | `{ timeControlId? }` | 加入快速匹配；默认 `standard` |
| `queue.leave` | `{}` | 取消匹配 |
| `room.create` | `{ name?, timeControlId? }` | 创建私人房间，返回 `{room}` |
| `room.join` | `{ roomId }` | 加入房间；第二人加入自动开局 |
| `room.leave` | `{}` | 离开等待/已结束房间；对局中请先认输 |
| `room.list` | `{}` | 等待中的房间列表 |
| `practice.start` | `{ color?, difficulty?, timeControlId? }` | 人机练习；返回 `{room,game}` |
| `spectate.list` | `{}` | 进行中的非练习对局 |
| `spectate.join` | `{ gameId }` | 旁观一局 |
| `spectate.leave` | `{}` | 退出旁观 |
| `game.move` | `{ x, y }` | 落子 |
| `game.resign` | `{}` | 认输 |
| `game.assist` | `{ enabled, difficulty? }` | 开启/收回自己的 AI 托管 |
| `negotiate.request` | `{ kind: "undo"\|"draw"\|"rematch" }` | 发起协商 |
| `negotiate.reply` | `{ kind, accept }` | 回应协商 |
| `negotiate.cancel` | `{ kind }` | 撤回自己的协商 |
| `chat.send` | `{ text }` | 发送聊天；≤200 字 |
| `player.rename` | `{ nickname }` | 修改昵称 |
| `session.sync` | `{}` | 手动拉取完整状态（调试用） |

时间规则 id：`blitz` / `quick` / `standard` / `slow`。  
AI 难度 id：`easy` / `normal` / `hard`。

## 5. 事件表

| event | data | 说明 |
|---|---|---|
| `session.state` | `{ session, eventId, server, lobby, queue, room, game, spectating }` | 全量会话快照；重连/缺口时发送 |
| `lobby.state` | `{ server, online, queued, rooms, games }` | 大厅在线数、房间列表、可旁观对局 |
| `queue.state` | `{ queued, position, size, timeControlId }` | 匹配状态 |
| `room.state` | `{ room }` | 房间快照；`room:null` 表示已离开/关闭 |
| `room.closed` | `{ reason }` | 房间关闭 |
| `game.start` | `{ game, room }` | 新对局（含再来一局） |
| `game.state` | `{ game, room }` | 对局全量快照（悔棋、重连、改名等） |
| `game.move` | `{ move, seq, turn, clocks, lastMove, winning?, forbidden? }` | 一手落子 |
| `game.clock` | `{ clocks, turn }` | 约 1 秒一次时间同步 |
| `game.ai` | `{ color, enabled, difficulty, nickname }` | 托管状态变化 |
| `game.end` | `{ game, room, record }` | 终局 + 完整棋谱 |
| `negotiate.pending` | `{ kind, fromColor, toColor, fromNickname, toNickname, expiresAt }` | 发起方收到 |
| `negotiate.incoming` | 同上 | 对手收到 |
| `negotiate.replied` | `{ kind, accepted, fromColor, toColor }` | 双方收到 |
| `negotiate.closed` | `{ kind, reason }` | `timeout` / `cancelled` / `rejected` / `game_over` / `nothing_to_undo` |
| `chat.message` | `{ message }` | 聊天消息（玩家/旁观者/系统） |
| `presence.state` | `{ color, nickname, isBot, online, graceEndsAt }` | 对手在线/断线/宽限截止 |
| `spectate.state` | `{ game, room }` | 旁观快照（`game.myColor = null`） |
| `spectate.count` | `{ count }` | 旁观人数 |
| `spectate.left` | `{}` | 自己已退出旁观 |
| `session.replaced` | `{}` | 同 token 新标签页接管事件流 |
| `ready` | `{ eventId, serverNow }` | SSE 连接就绪 |
| `hb` | `{ serverNow }` | 心跳 |

### 快照中的 Game

```json
{
  "id": "gameId",
  "roomId": "ABC123",
  "status": "playing | ended",
  "board": [225 个 0/1/2],
  "seq": 4,
  "turn": "black",
  "myColor": "black | white | null",
  "players": {
    "black": { "nickname": "A", "isBot": false, "online": true, "difficulty": null },
    "white": { "nickname": "AI·普通", "isBot": true, "online": true, "difficulty": "normal" }
  },
  "clocks": {
    "turn": "white",
    "serverNow": 1797000000000,
    "black": { "mainLeft": 280000, "periodsLeft": 3, "periodRemaining": 0, "inByoyomi": false, "expired": false },
    "white": { "mainLeft": 300000, "periodsLeft": 3, "periodRemaining": 0, "inByoyomi": false, "expired": false }
  },
  "moves": [
    { "n": 1, "color": "black", "x": 7, "y": 7, "at": 1797000000000, "spentMs": 1200, "clock": { "...": "..." } }
  ],
  "lastMove": { "x": 7, "y": 7, "color": "black" },
  "winLine": [{ "x": 3, "y": 7 }, "..."],
  "result": {
    "status": "win | draw | abort",
    "winner": "black | white | null",
    "reason": "five | resign | timeout | disconnect | forbidden | draw_agreed | board_full | aborted",
    "forbiddenType": "overline | double_four | double_three | null",
    "violatorColor": "black | null"
  },
  "negotiation": {
    "kind": "undo | draw | rematch",
    "fromColor": "black",
    "toColor": "white",
    "fromNickname": "A",
    "toNickname": "B",
    "expiresAt": 1797000015000
  },
  "ai": {
    "black": { "enabled": false, "difficulty": "normal" },
    "white": { "enabled": true, "difficulty": "normal" }
  },
  "spectatorCount": 2,
  "record": { "...": "终局后存在" },
  "isPractice": false,
  "timeControl": { "id": "standard", "mainMs": 300000, "periods": 3, "periodMs": 30000 },
  "startedAt": 1797000000000,
  "endedAt": null,
  "serverNow": 1797000000000
}
```

### 快照中的 Room

```json
{
  "id": "ABC123",
  "name": "周末慢棋",
  "kind": "private | match | practice",
  "status": "waiting | playing | ended",
  "timeControl": { "id": "standard", "...": "..." },
  "players": {
    "black": { "nickname": "A", "isBot": false, "online": true, "difficulty": null },
    "white": null
  },
  "myColor": "black",
  "gameId": null,
  "spectatorCount": 0,
  "chat": [
    { "id": "c1", "at": 1797000000000, "role": "player | spectator | system", "color": "black", "nickname": "A", "text": "你好" }
  ],
  "createdAt": 1797000000000
}
```

## 6. 错误码

| code | 含义 |
|---|---|
| `INVALID_REQUEST` | 请求格式/字段不合法 |
| `UNAUTHORIZED` | 缺少或无效 token |
| `SESSION_EXPIRED` | 会话已过期 |
| `NOT_IN_GAME` | 当前不在对局中 |
| `NOT_YOUR_TURN` | 还没轮到你 |
| `CELL_OCCUPIED` | 该位置已有棋子 |
| `OUT_OF_BOARD` | 坐标越界 |
| `GAME_OVER` | 对局已结束 |
| `GAME_IN_PROGRESS` | 对局进行中，不能退出房间 |
| `NEGOTIATION_PENDING` | 已有待处理协商 |
| `NO_PENDING_NEGOTIATION` | 没有待处理协商 |
| `NOTHING_TO_UNDO` | 没有可悔的棋 |
| `ROOM_NOT_FOUND` | 房间不存在 |
| `ROOM_FULL` | 房间已满 |
| `ROOM_STARTED` | 房间已开局 |
| `ROOM_GONE` | 房主已离线/房间已关闭 |
| `QUEUE_ALREADY` | 已在匹配队列 |
| `NOT_IN_QUEUE` | 不在匹配队列 |
| `CHAT_TOO_LONG` | 聊天超过 200 字 |
| `CHAT_EMPTY` | 空消息 |
| `RATE_LIMITED` | 操作过快 |
| `PEER_OFFLINE` | 对手离线 |
| `SPECTATE_NOT_FOUND` | 对局不存在/已结束 |
| `ALREADY_SPECTATING` | 已经在旁观该局 |
| `SERVER_ERROR` | 服务端内部错误 |

客户端会把 `error.message` 直接显示为中文 toast；业务代码可依赖稳定的 `error.code`。

## 7. 断线与恢复

```
SSE/长轮询断开
  → 客户端进入 reconnecting
  → 指数退避重连（0.8s → 5s）
  → SSE 连续失败 2 次 → 长轮询
  → 服务端保持会话 90 秒宽限
  → 重连成功：带 after 续传；缺口过大则 session.state
  → 刷新页面：sessionStorage token + /api/session 恢复
```

- 服务端 25 秒无 SSE/轮询/请求会标记离线。
- 离线后 90 秒宽限；对局中宽限耗尽判“对手离开”。
- 计时在断线期间继续。
- 同一 token 新标签页接管时，旧页收到 `session.replaced` 并停止重连。

## 8. 文件与健康检查

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 版本、uptime、会话/对局数量 |
| GET | `/api/record/:gameId` | 已结束棋谱（需 token） |
| GET | `/` | 客户端页面 |
| GET | `/css/*`、`/js/*`、`/shared/*` | 静态资源 |

## 9. 示例：最小对局流程

```http
POST /api/hello
{"nickname":"A"}

POST /api/hello
{"nickname":"B"}

POST /api/command            Authorization: Bearer A
{"cmdId":"1","type":"queue.join","data":{"timeControlId":"blitz"}}

POST /api/command            Authorization: Bearer B
{"cmdId":"2","type":"queue.join","data":{"timeControlId":"blitz"}}

GET  /api/events?ticket=...&after=0
→ event: game.start

POST /api/command            Authorization: Bearer A
{"cmdId":"3","type":"game.move","data":{"x":7,"y":7}}
→ event: game.move

POST /api/command            Authorization: Bearer B
{"cmdId":"4","type":"game.resign"}
→ event: game.end
```

## 10. 设计说明

- SSE 是标准 HTTP 响应，不需要 `Upgrade`，适合被防火墙/代理限制 WebSocket 的部署环境。
- 事件序号 + 环形缓冲 + 全量快照，使 SSE/长轮询/刷新恢复共用一套恢复逻辑。
- HTTP 指令天然支持 Bearer 鉴权、幂等 `cmdId`、限速与结构化错误。
- 高频双向实时场景（语音/光标同步）更适合 WebSocket；本项目按需求坚持 HTTP。
