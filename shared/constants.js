// Shared constants for the browser client, the Node server and the tests.
// This module must stay dependency-free and safe to import in both runtimes.

export const BOARD_SIZE = 15;
export const BOARD_CELLS = BOARD_SIZE * BOARD_SIZE;

export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

export const COLOR_NAME = Object.freeze({
  [BLACK]: 'black',
  [WHITE]: 'white',
});

export const COLOR_LABEL = Object.freeze({
  [BLACK]: '黑棋',
  [WHITE]: '白棋',
});

export function otherColor(color) {
  return color === BLACK ? WHITE : color === WHITE ? BLACK : EMPTY;
}

export const DIRECTIONS = Object.freeze([
  Object.freeze([1, 0]), // horizontal
  Object.freeze([0, 1]), // vertical
  Object.freeze([1, 1]), // diagonal down-right
  Object.freeze([1, -1]), // diagonal up-right
]);

export const FORBIDDEN = Object.freeze({
  OVERLINE: 'overline',
  DOUBLE_FOUR: 'double_four',
  DOUBLE_THREE: 'double_three',
});

export const FORBIDDEN_LABEL = Object.freeze({
  [FORBIDDEN.OVERLINE]: '长连禁手',
  [FORBIDDEN.DOUBLE_FOUR]: '四四禁手',
  [FORBIDDEN.DOUBLE_THREE]: '三三禁手',
});

export const RESULT_REASON = Object.freeze({
  FIVE: 'five',
  RESIGN: 'resign',
  TIMEOUT: 'timeout',
  DISCONNECT: 'disconnect',
  FORBIDDEN: 'forbidden',
  DRAW_AGREED: 'draw_agreed',
  BOARD_FULL: 'board_full',
  ABORTED: 'aborted',
});

export const RESULT_REASON_LABEL = Object.freeze({
  [RESULT_REASON.FIVE]: '五连',
  [RESULT_REASON.RESIGN]: '认输',
  [RESULT_REASON.TIMEOUT]: '超时',
  [RESULT_REASON.DISCONNECT]: '断线离开',
  [RESULT_REASON.FORBIDDEN]: '禁手',
  [RESULT_REASON.DRAW_AGREED]: '双方同意和棋',
  [RESULT_REASON.BOARD_FULL]: '棋盘已满',
  [RESULT_REASON.ABORTED]: '对局中止',
});

// Main time + byoyomi periods. Server is authoritative; the client only displays.
export const TIME_CONTROLS = Object.freeze([
  Object.freeze({ id: 'blitz', label: '闪电', short: '1分 + 1×20秒', mainMs: 60_000, periods: 1, periodMs: 20_000 }),
  Object.freeze({ id: 'quick', label: '快速', short: '3分 + 2×30秒', mainMs: 180_000, periods: 2, periodMs: 30_000 }),
  Object.freeze({ id: 'standard', label: '标准', short: '5分 + 3×30秒', mainMs: 300_000, periods: 3, periodMs: 30_000 }),
  Object.freeze({ id: 'slow', label: '慢棋', short: '10分 + 5×30秒', mainMs: 600_000, periods: 5, periodMs: 30_000 }),
]);

export const DEFAULT_TIME_CONTROL = 'standard';

export function getTimeControl(id) {
  return TIME_CONTROLS.find((tc) => tc.id === id) || TIME_CONTROLS.find((tc) => tc.id === DEFAULT_TIME_CONTROL);
}

export const AI_DIFFICULTIES = Object.freeze([
  Object.freeze({ id: 'easy', label: '简单', description: '会挡五连/活三，搜索较浅' }),
  Object.freeze({ id: 'normal', label: '普通', description: '会抓五连、挡四、挡活三、做双威胁' }),
  Object.freeze({ id: 'hard', label: '困难', description: '更深搜索，优先处理强制威胁' }),
]);

export const DEFAULT_AI_DIFFICULTY = 'normal';

export function getDifficulty(id) {
  return AI_DIFFICULTIES.find((d) => d.id === id) || AI_DIFFICULTIES.find((d) => d.id === DEFAULT_AI_DIFFICULTY);
}

export const NEGOTIATION_KINDS = Object.freeze(['undo', 'draw', 'rematch']);
export const NEGOTIATION_LABEL = Object.freeze({
  undo: '悔棋',
  draw: '求和',
  rematch: '再来一局',
});

export const NEGOTIATION_TIMEOUT_MS = 15_000;
export const RECONNECT_GRACE_MS = 90_000;
export const HEARTBEAT_MS = 10_000;
export const PRESENCE_TIMEOUT_MS = 25_000;

export const CHAT_MAX_LENGTH = 200;
export const CHAT_HISTORY_LIMIT = 80;
export const EVENT_RING_LIMIT = 500;

export const ERROR_MESSAGES = Object.freeze({
  INVALID_REQUEST: '请求格式不正确',
  UNAUTHORIZED: '登录已失效，请刷新页面',
  SESSION_EXPIRED: '会话已过期',
  SESSION_REPLACED: '当前会话已在其他窗口打开',
  NOT_IN_GAME: '当前不在对局中',
  NOT_YOUR_TURN: '还没轮到你',
  CELL_OCCUPIED: '该位置已有棋子',
  OUT_OF_BOARD: '超出棋盘范围',
  GAME_OVER: '对局已经结束',
  FORBIDDEN_MOVE: '禁手',
  NEGOTIATION_PENDING: '已有待处理的请求',
  NO_PENDING_NEGOTIATION: '没有待处理的请求',
  NOTHING_TO_UNDO: '没有可悔的棋',
  ROOM_NOT_FOUND: '房间不存在',
  ROOM_FULL: '房间已满',
  ROOM_STARTED: '对局已经开始，可以旁观',
  ROOM_GONE: '房间已解散',
  GAME_IN_PROGRESS: '对局进行中，请先认输或等待结束',
  QUEUE_ALREADY: '已经在匹配队列中',
  NOT_IN_QUEUE: '不在匹配队列中',
  CHAT_TOO_LONG: `聊天不能超过 ${CHAT_MAX_LENGTH} 字`,
  CHAT_EMPTY: '消息不能为空',
  RATE_LIMITED: '操作太频繁，请稍后再试',
  PEER_OFFLINE: '对手已离线',
  SPECTATE_NOT_FOUND: '对局不存在或已结束',
  ALREADY_SPECTATING: '已经在旁观该对局',
  SERVER_ERROR: '服务器开小差了',
});

export function errorMessage(code, fallback = '操作失败') {
  return ERROR_MESSAGES[code] || fallback;
}
