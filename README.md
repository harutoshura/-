# 连珠 · L3 在线五子棋

一个**纯 HTTP** 的 L3 五子棋在线对战项目：原生 Canvas 客户端 + 零依赖 Node.js 服务端。

- 不使用 WebSocket：实时推送走 **SSE**，失败自动降级 **HTTP 长轮询**。
- 不需要构建、不需要数据库、没有第三方依赖。
- 覆盖 `client.md` 的 L0–L3 能力，并且额外加入**人机练习**与**在线 AI 托管**。
- 服务端权威：落子、回合、计时、禁手、胜负全部由服务端裁定。

![大厅](docs/screenshots/lobby.png)

---

## 快速开始

要求：**Node.js 20+**（实测 Node 24）。

```powershell
node server/index.js
```

然后打开 <http://localhost:8080>。

Windows 也可以直接双击 `start.cmd`（会自动使用 PATH 里的 Node，找不到时尝试本机 DSH 自带 Node）。

### 本地双人对战

同一浏览器开两个标签页即可，每个标签页有独立的 `sessionStorage` 会话：

1. 两个标签页都打开 <http://localhost:8080>。
2. 都点「快速匹配」。
3. 对局开始后即可落子、聊天、悔棋、求和、AI 托管。

> 两个标签页默认会读取同一个昵称，可以在右上角昵称/设置里分别改掉。

### 局域网对战

服务端默认监听 `0.0.0.0:8080`。启动日志会打印 Network 地址，例如：

```
Network: http://192.168.1.23:8080
```

同一局域网的手机/电脑打开这个地址即可。首次启动 Windows 可能弹出防火墙提示，允许 Node.js 访问专用网络。

---

## 功能

### L3 能力对照

| 组 | 能力 | 状态 |
|---|---|---|
| L0 | 会话、心跳、断线重连、快速匹配、15×15 落子、认输、终局、错误反馈、Canvas 棋盘、大厅/对局/终局状态机 | ✅ |
| L1 | 昵称、悔棋、求和、再来一局、15 秒协商超时、拒绝/离开提示 | ✅ |
| L2 | 房间创建/加入/列表/邀请链接、聊天、旁观、旁观人数 | ✅ |
| L3 | 主时+读秒专业计时、棋谱回放/调速/跳转/导出 SGF+JSON、黑棋禁手（长连/四四/三三）判定与落点预警、3 套皮肤、WebAudio 音效、移动端触控、90 秒宽限重连+刷新恢复 | ✅ |
| 增强 | 人机练习（三档难度）、在线 AI 托管/收回、对手可见托管状态、AI 对 AI | ✅ |

### 在线对战

- 快速匹配：按时间规则排队，随机黑白。
- 私人房间：创建后生成 6 位房间号与邀请链接，第二人加入自动开局。
- 服务端校验所有落子：越界、重复落点、非己方回合、禁手、超时。
- 终局原因：五连、认输、超时、断线、禁手、双方和棋、棋盘下满。
- 断线 90 秒宽限；对手断线有提示；宽限耗尽按离开判负。
- 刷新页面：会话 token 保存在 `sessionStorage`，自动恢复当前对局。

### 规则

采用**标准连珠禁手**：

- 黑先；黑棋恰好五连胜；白棋五连及以上胜。
- 黑棋长连（≥6）、四四、三三判负。
- 一手同时成五和禁手形状时，**五连优先**。
- 黑方回合显示禁手红叉；点击弹出二次确认，确认后服务端判负。
- 禁手弹窗使用真实鼠标/触摸可交互；确认后正确显示「你因三三禁手判负」，终局按钮可继续操作。

![禁手确认](docs/screenshots/forbidden-dialog.png)

- 详细规则解释见 [docs/RULES.md](docs/RULES.md)。

### 专业计时

四档预设：

| 预设 | 主时 | 读秒 |
|---|---|---|
| 闪电 | 1 分钟 | 1×20 秒 |
| 快速 | 3 分钟 | 2×30 秒 |
| 标准（默认） | 5 分钟 | 3×30 秒 |
| 慢棋 | 10 分钟 | 5×30 秒 |

- 服务端权威计时；客户端平滑倒计时并每 1 秒校准。
- 主时耗尽进入读秒，每手 30 秒，超时消耗一个读秒周期。
- **断线期间计时继续**，不暂停棋钟。

### 协商

- **悔棋**：同意后回退到发起方行棋的局面（通常 1–2 手）；15 秒未回应自动关闭。
- **求和**：同意即和棋。
- **再来一局**：双方同意后同房间重开，黑白互换，计时重置，聊天保留。
- 对手离线/拒绝/超时/房间结束都有明确提示。

### 房间、聊天、旁观

![房间](docs/screenshots/room.png)

- 房间号复制/邀请链接：`http://host/?room=CODE` 打开自动加入。
- 聊天支持玩家和旁观者，200 字、服务端限速、历史消息、系统提示。
- 旁观：实时棋盘、计时、聊天、旁观人数；棋盘只读；终局可复盘。
- 旁观者支持发聊天消息（带「观战」标记）。

### 棋谱复盘

![复盘](docs/screenshots/replay.png)

- 单步前进/后退、跳到开局/终局、拖动滑杆。
- 自动播放与 0.8×/1×/1.8×/4× 速度。
- 手数列表点击跳转，显示每手用时。
- 导出 JSON 棋谱和 SGF。
- 最近一局自动保存在 `localStorage`，大厅可直接复盘。

### AI

![AI 托管](docs/screenshots/assist.png)

- **人机练习**：执黑/执白、三档难度、四档时间；服务端运行 AI，复用完整对局管线。
- **在线 AI 托管**：真人对局中随时开启/收回。开启后 AI 替你的颜色落子，对手可见「AI 托管中」标记。
- 托管方断线/切后台：宽限期内 AI 继续走；宽限耗尽按离开终局。
- 人机练习中，悔棋/求和/再来一局由 AI 延迟自动接受。
- 双方都开托管 → AI 对 AI，服务端轮流调度。
- AI 不会走禁手；棋盘/计时/胜负仍由正常对局引擎裁定。

### 界面与移动端

- 3 套皮肤：檀木（默认）、素白、墨玉。

| 素白 | 墨玉 |
|---|---|
| ![素白](docs/screenshots/skin-paper.png) | ![墨玉](docs/screenshots/skin-ink.png) |

- 响应式：桌面三栏、平板两栏、手机单栏 + 底部抽屉布局。
- 手机触控落子、坐标/手数显示、落子动画、禁手提示。
- WebAudio 合成落子/提示/胜负音效，可关闭、可调音量，首次触摸后解锁。
- 支持 `prefers-reduced-motion`。

![移动端](docs/screenshots/mobile.png)

---

## 技术方案

### 传输

```
浏览器 ── POST /api/command（指令） ──┐
        ── GET  /api/events（SSE）  ──┼── Node.js HTTP 服务端
        ── GET  /api/poll（兜底）    ──┘
```

- SSE 是标准 HTTP 响应，不需要 WebSocket 升级。
- 每条事件有递增 `id`，断线带 `after` 续传；事件缺口自动发全量快照。
- SSE 连续失败 2 次自动切长轮询；长轮询同样是普通 HTTP 请求。
- 10 秒心跳；25 秒无心跳视为断线；指数退避重连。
- 服务端事件环形缓冲 500 条，重连/刷新可直接续传。

详细端点、指令、事件与错误码见 [docs/PROTOCOL.md](docs/PROTOCOL.md)。

### 目录

```
五子棋/
├─ client/                 # 原生 ES Modules + Canvas 2D
│  ├─ index.html
│  ├─ css/{base,layout,components}.css
│  └─ js/{net,protocol,state,game,render,ui,audio}
├─ server/                 # 零依赖 Node HTTP/SSE 服务端
│  ├─ index.js
│  ├─ http/                # 路由/JSON/SSE/静态文件
│  └─ core/                # 会话、房间、对局、计时、AI
├─ shared/                 # 浏览器+Node 共用的规则/常量
├─ tests/                  # 规则、计时、AI、HTTP 集成测试
├─ docs/                   # 协议、规则、验收截图
├─ PLAN.md                 # 实现前方案
├─ client.md               # 原始 L0–L3 参考文档
├─ start.cmd
└─ package.json
```

### 服务端权威

客户端本地只做镜像与提示：

- 落子前用 `shared/rules.js` 预检禁手并显示红叉；
- 最终是否合法、是否五连、是否禁手、剩余时间、终局原因全部以服务端事件为准；
- 客户端不能通过改前端伪造走子/胜负。

### 关键实现

- `shared/rules.js`：连珠胜负/长连/四四/三三，只统计经过落点的新增形状，避免远处旧三误判；服务端与客户端共用同一份。
- `server/core/clock.js`：主时+读秒，可注入时间用于单元测试。
- `server/core/ai.js`：候选点截断 + 棋型评分 + alpha-beta，简单/普通/困难三档，每步 25–150ms 预算。
- `server/core/app.js`：会话、事件序列、SSE/长轮询、匹配、房间、旁观、聊天、宽限重连。
- `client/js/render/board-view.js`：HiDPI Canvas、坐标映射、棋子渐变/阴影、最后一手、胜利连珠、禁手标记、悬停预览、落子动画。

---

## 测试

```powershell
# 单进程运行全部测试，适合本地/CI
node tests/run-all.js

# 或使用 Node 自带 test runner
npm test
```

覆盖：

- 规则 15 项：五连/长连/四四/三三/五连优先/盘端/假阳性/棋盘重建。
- 计时 8 项：主时、读秒、周期消耗、超时、边界落子。
- AI 7 项：天元开局、抓五连、挡四、避禁手、合法着法、三档耗时、五连优先。
- HTTP 集成 8 项：匹配、落子、五连、棋谱、房间、聊天、旁观、协商、人机、托管、断线离房、改名、非法指令。

本机验收使用无头 Edge（CDP）实际执行了双标签联机、聊天、旁观、复盘、再来一局、AI 托管、断线重连、刷新恢复、SSE 被阻断时自动切长轮询、桌面/移动端截图。

### 浏览器兼容

- Chrome / Edge / Firefox 最新两个大版本。
- 移动端 Chromium / Safari 现代版本。
- 需要支持 ES Modules、Canvas 2D、EventSource、fetch、WebAudio、ResizeObserver。

---

## 部署

### 局域网

服务端监听 `0.0.0.0`，用启动日志里的 Network 地址访问即可。放行 Windows 防火墙的 Node.js 专用网络访问。

### 公网：Nginx + HTTPS

SSE 必须关闭反向代理缓冲：

```nginx
server {
    listen 443 ssl http2;
    server_name gomoku.example.com;

    # ssl_certificate / ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        add_header X-Accel-Buffering no;
    }
}
```

- 如果代理仍然缓冲 SSE，客户端连续失败 2 次会自动切到长轮询，不需要改客户端。
- HTTPS 下 SSE/长轮询同样工作，无需额外协议。
- 不建议在 Cloudflare 免费代理后依赖流式 SSE；长轮询兜底可用。

### Caddy

```caddy
gomoku.example.com {
    reverse_proxy 127.0.0.1:8080 {
        flush_interval -1
    }
}
```

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8080` | HTTP 端口 |
| `HOST` | `0.0.0.0` | 监听地址 |

```powershell
$env:PORT=9000; node server/index.js
```

---

## 安全与限制

### 已做

- Bearer token 会话；token 存 `sessionStorage`（每个标签页独立）。
- 同源校验、请求体 32KB 上限、指令/聊天限速。
- 所有用户文本通过 `textContent` 渲染；服务端清洗控制字符；无 `innerHTML` 用户内容。
- 静态文件路径穿越防护、CSP、`X-Content-Type-Options`、`X-Frame-Options` 等响应头。
- 服务端权威，禁止客户端伪造对局结果。

### 限制

- **服务端内存态**：重启后房间、对局、棋谱清空；无数据库/账号/排行榜。
- **断线计时继续**：拔网线不能暂停棋钟。
- **AI 是启发式搜索**，不是连珠求解器；普通档能抓五连/挡四/做双威胁，但不能保证最强。
- **禁手判定**按常用连珠口径实现，复合边界形状以 `docs/RULES.md` 与测试为准。
- **无 WebSocket**：这是本项目的明确取舍；若以后需要高频双向实时，可替换 `client/js/net/transport.js` 与服务端事件出口，棋局逻辑不动。
- **无 Dockerfile**：按本次确认范围提供本地/局域网 + 公网部署说明；需要时可补 Docker。

### 常见问题

| 现象 | 处理 |
|---|---|
| 端口被占用 | `$env:PORT=8081; node server/index.js` |
| 显示「兼容模式」 | SSE 被代理缓冲/阻断，已自动切长轮询；检查 Nginx `proxy_buffering off` |
| 刷新后会话过期 | 服务端重启会丢失内存态会话；刷新页面会创建新会话 |
| 两个标签页同名 | 昵称存在 `localStorage`，在设置里分别改掉 |
| 对手看到「AI 托管中」 | 这是有意的公平性设计，不是 bug |
| 页面一直显示「正在连接」 | 确认服务端已启动、地址和端口正确、防火墙放行 |

---

## 验收记录

- 2026-12-11：`node tests/run-all.js` 全部通过（38 项）。
- 无头 Edge 双标签：快速匹配 → 对局 → 五连 → 棋谱 → 复盘 → 再来一局（黑白互换）。
- 房间：A 创建 → B 加入 → 自动开局；C 旁观、旁观聊天、旁观人数。
- 协商：悔棋同意/棋盘回退、求和终局、再来一局对话。
- AI：人机练习落子、AI 托管自动落子、对手可见徽标、托管收回。
- 断线：模拟断线 5 秒恢复；刷新页面恢复棋盘/计时/聊天。
- 传输：阻断 SSE 后自动切长轮询，仍能开局/落子。
- 实际双人实测：禁手弹窗真实鼠标确认后可正常点击；确认后正确判负并显示「你因三三禁手判负」，终局按钮可继续操作。
- 响应式：1440×900 桌面、390×844 移动端无横向滚动。

---

## 设计文档

- [PLAN.md](PLAN.md)：实现前方案、L3 矩阵、协议草案、AI 与取舍。
- [client.md](client.md)：原始 L0–L3 客户端参考文档。
- [docs/PROTOCOL.md](docs/PROTOCOL.md)：HTTP/SSE 协议端点、指令、事件、错误码。
- [docs/RULES.md](docs/RULES.md)：连珠规则、计时、协商、AI 口径。
