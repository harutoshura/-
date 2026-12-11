import { FORBIDDEN_LABEL } from '/shared/constants.js';
import { Api, ApiError } from './net/api.js';
import { Transport } from './net/transport.js';
import { Store } from './state/store.js';
import { Board } from './game/board.js';
import { ClientClock } from './game/clock.js';
import { ReplayController } from './game/replay.js';
import { BoardView } from './render/board-view.js';
import { Sfx } from './audio/sfx.js';
import { Toasts } from './ui/toast.js';
import { Dialogs } from './ui/dialog.js';
import { Views } from './ui/views.js';
import { $, copyText, setText } from './ui/dom.js';
import {
  loadLastRecord,
  loadNickname,
  loadSettings,
  saveLastRecord as persistRecord,
  saveNickname,
  saveSettings,
} from './config.js';

const initialState = {
  ready: false,
  connection: 'connecting',
  transportMode: 'sse',
  session: null,
  server: null,
  lobby: null,
  queue: null,
  room: null,
  game: null,
  spectating: null,
  view: 'lobby',
  settings: loadSettings(),
  negotiation: null,
  pendingAction: null,
  reconnectStartedAt: 0,
  graceEndsAtSelf: 0,
  opponentGraceEndsAt: 0,
  debugLines: [],
  replay: null,
};

const store = new Store(initialState);
const api = new Api();
const toasts = new Toasts();
const dialogs = new Dialogs();
const sfx = new Sfx(store.get().settings);
const board = new Board();
const clock = new ClientClock();

const boardView = new BoardView($('#game-canvas'), {
  onPoint: handleBoardPoint,
  getSkin: () => store.get().settings.skin,
  getPrefs: () => store.get().settings,
});

const replayView = new BoardView($('#replay-canvas'), {
  interactive: false,
  getSkin: () => store.get().settings.skin,
  getPrefs: () => store.get().settings,
});

const replay = new ReplayController({
  boardView: replayView,
  onUpdate: (info) => {
    store.set({ replay: info });
  },
});

const handlers = {
  quickMatch,
  cancelQueue,
  startPractice,
  createRoom,
  joinRoom,
  refreshRooms,
  refreshGames,
  goLobby,
  goSpectate,
  spectate: spectateGame,
  openNickname,
  saveNickname: saveNicknameFromDrawer,
  toggleSound,
  settingsChanged,
  simulateDrop,
  forceReconnect,
  copyInvite,
  leaveRoom,
  sendChat,
  requestNegotiation,
  requestRematch,
  resign,
  toggleAssist,
  negotiationAccept,
  negotiationReject,
  openReplay,
  closeReplay,
  exitSpectate,
};

const views = new Views({
  getState: () => store.get(),
  handlers,
  boardView,
  replayView,
  replay,
  clock,
});

const transport = new Transport(api, {
  onEvent,
  onResync,
  onConnection: handleConnection,
  onFatal: handleFatal,
  onLog: handleDebugLog,
  onServerTime: () => {},
});

store.subscribe(() => views.render());
setInterval(() => views.tick(), 250);

// Small diagnostics handle used by the headless browser acceptance scripts.
window.__gomoku = { store, api, board, clock, boardView, replay, replayView, transport, views };

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && store.get().ready && store.get().connection !== 'online') transport.forceReconnect();
});
document.addEventListener('pointerdown', () => sfx.unlock(), { once: true });

$('#btn-boot-retry')?.addEventListener('click', () => boot());

emptyBoardView();
boot();

// ---------------------------------------------------------------------------
// boot & snapshot
// ---------------------------------------------------------------------------

async function boot() {
  const overlay = $('#boot-overlay');
  const retry = $('#btn-boot-retry');
  overlay?.classList.remove('hidden');
  retry?.classList.add('hidden');
  setText($('#boot-text'), '正在连接服务器…');
  try {
    let snapshot = null;
    if (api.token) snapshot = await api.resume();
    if (!snapshot) {
      const nickname = loadNickname() || `棋友${Math.floor(1000 + Math.random() * 9000)}`;
      const hello = await api.hello(nickname);
      saveNickname(hello.state.session.nickname);
      snapshot = hello.state;
    }
    applySnapshot(snapshot, { silent: true });
    store.set({ ready: true });
    transport.start(Number(snapshot.eventId) || 0);
    overlay?.classList.add('hidden');
    views.render();

    const params = new URLSearchParams(location.search);
    const invitedRoom = params.get('room');
    if (invitedRoom) {
      history.replaceState(null, '', location.pathname);
      setTimeout(() => joinRoom(invitedRoom), 300);
    }
  } catch (error) {
    console.error(error);
    const message = error instanceof ApiError ? error.message : '无法连接服务器';
    setText($('#boot-text'), `${message}。请确认服务端已启动，然后重试。`);
    retry?.classList.remove('hidden');
    store.set({ connection: 'offline', ready: false });
  }
}

function applySnapshot(snapshot, { silent = false } = {}) {
  if (!snapshot) return;
  const current = store.get();
  const game = snapshot.game || null;
  const spectating = snapshot.spectating || null;
  const room = snapshot.room || null;
  let view = 'lobby';
  if (game) view = 'game';
  else if (spectating) view = 'game';
  else if (room) view = 'room';

  const activeGame = game || spectating;
  const negotiation = activeGame ? negotiationFromGame(activeGame) : null;
  const next = {
    session: snapshot.session || current.session,
    server: snapshot.server || current.server,
    lobby: snapshot.lobby || current.lobby,
    queue: snapshot.queue || current.queue,
    room,
    game: activeGame,
    spectating,
    view,
    negotiation,
    pendingAction: null,
    lastEventId: Number.isFinite(snapshot.eventId) ? snapshot.eventId : current.lastEventId,
  };
  if (activeGame?.status === 'ended' && activeGame.record) {
    next.lastRecord = activeGame.record;
    persistRecord(activeGame.record);
  }
  store.set(next);
  if (activeGame) syncGameToBoard(activeGame);
  else emptyBoardView();
  views.render();
  if (!silent && activeGame) toasts.info(spectating ? '已进入观战' : '已恢复对局');
}

function negotiationFromGame(game) {
  if (!game?.negotiation) return null;
  const mode = game.negotiation.fromColor === game.myColor ? 'pending' : 'incoming';
  return { mode, ...game.negotiation };
}

// ---------------------------------------------------------------------------
// board sync
// ---------------------------------------------------------------------------

function syncGameToBoard(game) {
  const settings = store.get().settings;
  board.applySnapshot(game, { showForbidden: settings.forbiddenHints, spectator: !game.myColor });
  clock.sync(game.clocks, game.timeControl, { running: game.status === 'playing' });
  boardView.setData({
    grid: board.grid,
    moves: board.moves,
    lastMove: board.lastMove,
    winLine: board.winLine,
    forbidden: board.forbidden,
    myColor: game.myColor,
    turn: game.turn,
    status: game.status,
    spectator: !game.myColor,
  });
  const canInteract = Boolean(game.myColor) && game.status === 'playing' && !game.ai?.[game.myColor]?.enabled;
  boardView.setInteractive(canInteract);
}

function emptyBoardView() {
  board.reset();
  clock.reset();
  boardView.setData({
    grid: board.grid,
    moves: [],
    lastMove: null,
    winLine: null,
    forbidden: new Map(),
    myColor: null,
    turn: 'black',
    status: 'idle',
    spectator: true,
  });
  boardView.setInteractive(false);
}

function refreshBoardData(game, { animateMove = null } = {}) {
  boardView.setData({
    grid: board.grid,
    moves: board.moves,
    lastMove: board.lastMove,
    winLine: board.winLine,
    forbidden: board.forbidden,
    myColor: game.myColor,
    turn: game.turn,
    status: game.status,
    spectator: !game.myColor,
  });
  const canInteract = Boolean(game.myColor) && game.status === 'playing' && !game.ai?.[game.myColor]?.enabled;
  boardView.setInteractive(canInteract);
  if (animateMove) boardView.animateMove(animateMove.x, animateMove.y, animateMove.color);
}

// ---------------------------------------------------------------------------
// event routing
// ---------------------------------------------------------------------------

function onEvent(type, data) {
  switch (type) {
    case 'session.state':
      applySnapshot(data);
      break;
    case 'lobby.state':
      store.set({ lobby: data });
      break;
    case 'queue.state':
      store.set({ queue: data });
      break;
    case 'room.state':
      handleRoomState(data);
      break;
    case 'room.closed':
      handleRoomClosed(data);
      break;
    case 'game.start':
      handleGameStart(data);
      break;
    case 'game.state':
      handleGameState(data);
      break;
    case 'game.move':
      handleGameMove(data);
      break;
    case 'game.clock':
      handleGameClock(data);
      break;
    case 'game.ai':
      handleGameAI(data);
      break;
    case 'game.end':
      handleGameEnd(data);
      break;
    case 'negotiate.pending':
      handleNegotiationPending(data);
      break;
    case 'negotiate.incoming':
      handleNegotiationIncoming(data);
      break;
    case 'negotiate.replied':
      handleNegotiationReplied(data);
      break;
    case 'negotiate.closed':
      handleNegotiationClosed(data);
      break;
    case 'chat.message':
      handleChatMessage(data);
      break;
    case 'presence.state':
      handlePresence(data);
      break;
    case 'spectate.state':
      handleSpectateState(data);
      break;
    case 'spectate.count':
      handleSpectateCount(data);
      break;
    case 'spectate.left':
      handleSpectateLeft();
      break;
    default:
      break;
  }
}

function handleRoomState(data) {
  const room = data?.room || null;
  if (!room) {
    store.set({ room: null, game: null, view: 'lobby' });
    emptyBoardView();
    return;
  }
  store.set({ room });
  if (room.status === 'waiting' && !store.get().game) store.set({ view: 'room' });
}

function handleRoomClosed(data) {
  toasts.info(data?.reason || '房间已关闭');
  store.set({ room: null, game: null, view: 'lobby', negotiation: null });
  emptyBoardView();
}

function handleGameStart(data) {
  const game = data?.game;
  if (!game) return;
  const current = store.get();
  const isNewGame = !current.game || current.game.id !== game.id;
  const room = data.room || current.room;
  store.set({
    game,
    room,
    spectating: null,
    view: 'game',
    negotiation: null,
    pendingAction: null,
    reconnectStartedAt: 0,
    graceEndsAtSelf: 0,
    opponentGraceEndsAt: 0,
  });
  syncGameToBoard(game);
  views.switchTab('moves');
  views.render();
  if (isNewGame) {
    sfx.notify();
    if (game.myColor) toasts.success(game.myColor === 'black' ? '对局开始，你执黑先行' : '对局开始，你执白后行');
    else toasts.info('已进入观战');
  }
}

function handleGameState(data) {
  const game = data?.game;
  if (!game) return;
  const room = data.room || store.get().room;
  store.set({
    game,
    room,
    view: 'game',
    negotiation: negotiationFromGame(game),
    pendingAction: null,
  });
  syncGameToBoard(game);
  if (game.status === 'ended' && game.record) {
    persistRecord(game.record);
    store.set({ lastRecord: game.record });
  }
  views.render();
}

function handleGameMove(data) {
  const current = store.get();
  const game = current.game;
  if (!game || game.status !== 'playing' || !data?.move) return;
  if (Number(data.seq) <= Number(game.seq || 0)) return;
  const moves = [...(game.moves || []), data.move];
  const next = {
    ...game,
    seq: data.seq,
    turn: data.turn,
    clocks: data.clocks,
    lastMove: data.lastMove,
    moves,
  };
  board.applyMove(data.move, data.turn);
  next.board = Array.from(board.grid);
  clock.sync(data.clocks, game.timeControl, { running: true });
  store.set({ game: next, pendingAction: null });
  refreshBoardData(next, { animateMove: data.move });
  sfx.place(data.move.color);
  if (data.move.forbidden) sfx.forbidden();
  views.render();
  if (data.move.forbidden) {
    toasts.error(`${FORBIDDEN_LABEL[data.move.forbidden] || '禁手'}：${data.move.color === 'black' ? '黑方' : '白方'}判负`);
  }
}

function handleGameClock(data) {
  const game = store.get().game;
  if (!game || game.status !== 'playing' || !data?.clocks) return;
  const next = { ...game, clocks: data.clocks, turn: data.turn || game.turn };
  store.set({ game: next });
  clock.sync(data.clocks, game.timeControl, { running: true });
  views.render();
}

function handleGameAI(data) {
  const game = store.get().game;
  if (!game || !data?.color) return;
  const ai = { ...game.ai, [data.color]: { enabled: Boolean(data.enabled), difficulty: data.difficulty || 'normal' } };
  const next = { ...game, ai };
  store.set({ game: next });
  if (data.color === game.myColor) {
    refreshBoardData(next);
    toasts.info(data.enabled ? 'AI 已接管你的棋局' : '你已收回控制权');
  } else {
    toasts.info(data.enabled ? '对手开启了 AI 托管' : '对手收回了 AI 托管');
  }
  views.render();
}

function handleGameEnd(data) {
  const current = store.get();
  const game = data?.game;
  if (!game) return;
  store.set({
    game,
    room: data.room || current.room,
    view: 'game',
    negotiation: null,
    pendingAction: null,
  });
  syncGameToBoard(game);
  if (data.record) {
    persistRecord(data.record);
    store.set({ lastRecord: data.record });
  }
  const result = game.result;
  if (result?.status === 'win' && game.myColor) {
    if (result.winner === game.myColor) sfx.win();
    else sfx.lose();
  } else {
    sfx.notify();
  }
  views.render();
}

function handleNegotiationPending(data) {
  store.set({ negotiation: { mode: 'pending', ...data }, pendingAction: null });
  views.render();
}

function handleNegotiationIncoming(data) {
  store.set({ negotiation: { mode: 'incoming', ...data } });
  sfx.notify();
  if (data.kind === 'rematch') {
    const title = '对手想再来一局';
    dialogs
      .open({
        title,
        message: `${data.fromNickname || '对手'} 邀请你再来一局，黑白会互换、计时重置。`,
        actions: [
          { label: '拒绝', value: false, variant: 'ghost' },
          { label: '再来一局', value: true, variant: 'primary' },
        ],
        dismissValue: false,
      })
      .then(async (accept) => {
        try {
          await api.command('negotiate.reply', { kind: 'rematch', accept: Boolean(accept) });
          store.set({ negotiation: null });
        } catch (error) {
          handleError(error);
        }
        views.render();
      });
    views.render();
    return;
  }
  const label = { undo: '悔棋', draw: '求和', rematch: '再来一局' }[data.kind] || '协商';
  toasts.info(`对手请求${label}`);
  views.render();
}

function handleNegotiationReplied(data) {
  const label = { undo: '悔棋', draw: '求和', rematch: '再来一局' }[data.kind] || '协商';
  toasts.info(data.accepted ? `对方同意了${label}` : `对方拒绝了${label}`);
  store.set({ negotiation: null });
  views.render();
}

function handleNegotiationClosed(data) {
  const label = { undo: '悔棋', draw: '求和', rematch: '再来一局' }[data.kind] || '协商';
  const reasons = {
    timeout: '超时未回应',
    cancelled: '请求已撤回',
    rejected: '请求被拒绝',
    peer_left: '对手已离开',
    game_over: '对局已结束',
    nothing_to_undo: '没有可悔的棋',
  };
  if (data.reason !== 'rejected') toasts.info(`${label}：${reasons[data.reason] || data.reason}`);
  store.set({ negotiation: null });
  views.render();
}

function handleChatMessage(data) {
  const current = store.get();
  if (!current.room || !data?.message) return;
  const chat = [...(current.room.chat || []), data.message].slice(-80);
  store.set({ room: { ...current.room, chat } });
  sfx.message();
  views.render();
}

function handlePresence(data) {
  const current = store.get();
  const game = current.game;
  if (!game || !data?.color) return;
  const players = {
    ...game.players,
    [data.color]: { ...game.players?.[data.color], online: Boolean(data.online) },
  };
  const next = { ...game, players };
  store.set({ game: next });
  refreshBoardData(next);
  if (data.color !== game.myColor) {
    if (data.online) toasts.success(`${data.nickname} 已重新连接`);
    else toasts.error(`${data.nickname} 掉线了，等待重连…`);
  }
  views.render();
}

function handleSpectateState(data) {
  const game = data?.game;
  if (!game) return;
  const spectating = { ...game, myColor: null };
  store.set({
    game: spectating,
    room: data.room || store.get().room,
    spectating,
    view: 'game',
    negotiation: null,
    pendingAction: null,
  });
  syncGameToBoard(spectating);
  views.switchTab('moves');
  views.render();
  toasts.info('已进入观战');
}

function handleSpectateCount(data) {
  const game = store.get().game;
  if (!game) return;
  store.set({ game: { ...game, spectatorCount: data?.count || 0 } });
  views.render();
}

function handleSpectateLeft() {
  store.set({ game: null, room: null, spectating: null, view: 'lobby', negotiation: null });
  emptyBoardView();
  views.render();
  toasts.info('已退出观战');
}

function handleConnection({ state, mode }) {
  const current = store.get();
  const previous = current.connection;
  const patch = { connection: state, transportMode: mode };
  if (state === 'online') {
    patch.reconnectStartedAt = 0;
    patch.graceEndsAtSelf = 0;
    if (previous !== 'online' && current.ready && previous !== 'connecting') toasts.success('连接已恢复');
  } else if (state === 'reconnecting') {
    if (!current.reconnectStartedAt) patch.reconnectStartedAt = Date.now();
    if (!current.graceEndsAtSelf) patch.graceEndsAtSelf = Date.now() + 90_000;
  }
  store.set(patch);
  views.render();
}

function handleFatal({ reason }) {
  transport.stop();
  const replaced = reason === 'replaced';
  store.set({
    connection: replaced ? 'replaced' : 'offline',
    ready: false,
    view: 'lobby',
    game: null,
    room: null,
    spectating: null,
    negotiation: null,
  });
  emptyBoardView();
  views.render();
  if (replaced) {
    dialogs.open({
      title: '会话已被接管',
      message: '这个棋手会话已经在另一个窗口打开。本窗口停止同步，请关闭或刷新页面。',
      actions: [{ label: '知道了', value: true, variant: 'primary' }],
    });
  } else {
    api.clearToken();
    dialogs.open({
      title: '会话已过期',
      message: '登录状态已失效。刷新页面会创建一个新的会话。',
      actions: [{ label: '刷新页面', value: true, variant: 'primary' }],
    }).then(() => location.reload());
  }
}

function onResync(snapshot) {
  if (!snapshot) return;
  applySnapshot(snapshot, { silent: true });
  toasts.info('已同步最新对局状态');
}

function handleDebugLog(lines) {
  const state = store.get();
  state.debugLines = lines;
  if (state.settings.debug && views.settingsOpen) views.renderDebug();
}

// ---------------------------------------------------------------------------
// actions
// ---------------------------------------------------------------------------

async function quickMatch(timeControlId) {
  if (store.get().connection !== 'online') return toasts.error('尚未连接服务器');
  try {
    await api.command('queue.join', { timeControlId });
  } catch (error) {
    handleError(error);
  }
}

async function cancelQueue() {
  try {
    await api.command('queue.leave');
  } catch (error) {
    handleError(error);
  }
}

async function startPractice(options) {
  try {
    const result = await api.command('practice.start', options);
    if (result?.game && store.get().game?.id !== result.game.id) {
      handleGameStart({ game: result.game, room: result.room });
    }
  } catch (error) {
    handleError(error);
  }
}

async function createRoom({ name, timeControlId }) {
  try {
    const result = await api.command('room.create', { name, timeControlId });
    if (result?.room) {
      store.set({ room: result.room, game: null, view: 'room' });
      views.render();
    }
  } catch (error) {
    handleError(error);
  }
}

async function joinRoom(roomId) {
  if (!roomId) return;
  try {
    await api.command('room.join', { roomId: String(roomId).trim().toUpperCase() });
    setTimeout(() => {
      if (!store.get().game) refreshState();
    }, 600);
  } catch (error) {
    handleError(error);
  }
}

async function refreshRooms() {
  try {
    const result = await api.command('room.list');
    const lobby = store.get().lobby || {};
    store.set({ lobby: { ...lobby, rooms: result.rooms || [] } });
    views.render();
  } catch (error) {
    handleError(error);
  }
}

async function refreshGames() {
  try {
    const result = await api.command('spectate.list');
    const lobby = store.get().lobby || {};
    store.set({ lobby: { ...lobby, games: result.games || [] } });
    views.render();
  } catch (error) {
    handleError(error);
  }
}

async function goLobby() {
  const state = store.get();
  if (state.game?.status === 'playing' && state.game.myColor) {
    toasts.info('对局进行中，请先认输或等待结束');
    return;
  }
  if (state.spectating) return exitSpectate();
  if (state.room && state.room.status === 'waiting') return leaveRoom({ toLobby: true });
  if (state.room) return leaveRoom({ toLobby: true, silent: true });
  store.set({ view: 'lobby', game: null, negotiation: null });
  emptyBoardView();
  views.render();
}

async function goSpectate() {
  const state = store.get();
  if (state.game?.status === 'playing' && state.game.myColor) {
    toasts.info('对局进行中，暂时不能旁观其他对局');
    return;
  }
  if (state.spectating) return exitSpectate();
  await refreshGames();
  store.set({ view: 'lobby' });
  views.render();
  setTimeout(() => $('#spectate-list')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
}

async function spectateGame(gameId) {
  if (!gameId) return;
  try {
    await api.command('spectate.join', { gameId });
    setTimeout(() => {
      if (!store.get().spectating) refreshState();
    }, 700);
  } catch (error) {
    handleError(error);
  }
}

async function openNickname() {
  const state = store.get();
  const value = await dialogs.prompt({
    title: '设置昵称',
    message: '昵称会显示在房间、对局和聊天中。',
    label: '昵称',
    value: state.session?.nickname || '',
    maxLength: 24,
    okText: '保存',
  });
  if (value) await renameTo(value);
}

async function saveNicknameFromDrawer(value) {
  if (value?.trim()) await renameTo(value.trim());
  else toasts.error('昵称不能为空');
}

async function renameTo(nickname) {
  try {
    const result = await api.command('player.rename', { nickname });
    const state = store.get();
    store.set({ session: { ...state.session, nickname: result.nickname } });
    saveNickname(result.nickname);
    views.render();
    toasts.success('昵称已更新');
  } catch (error) {
    handleError(error);
  }
}

function toggleSound() {
  const state = store.get();
  const settings = { ...state.settings, sound: !state.settings.sound };
  applySettings(settings);
  if (settings.sound) {
    sfx.unlock();
    sfx.notify();
  }
}

function settingsChanged(settings) {
  applySettings({
    ...settings,
    volume: Math.min(1, Math.max(0, Number(settings.volume) || 0)),
  });
}

function applySettings(settings) {
  const oldSkin = store.get().settings.skin;
  saveSettings(settings);
  sfx.setSettings(settings);
  store.set({ settings });
  if (settings.skin !== oldSkin) boardView.setPalette();
  if (store.get().game) syncGameToBoard(store.get().game);
  views.render();
}

function simulateDrop() {
  if (!store.get().ready) return;
  transport.simulateDrop(5000);
  toasts.info('已模拟断线 5 秒，观察重连流程');
}

function forceReconnect() {
  transport.forceReconnect();
  toasts.info('正在重试连接…');
}

async function copyInvite() {
  const room = store.get().room;
  if (!room) return;
  const url = `${location.origin}/?room=${encodeURIComponent(room.id)}`;
  const ok = await copyText(url);
  toasts[ok ? 'success' : 'error'](ok ? '邀请链接已复制' : '复制失败，请手动复制房间号');
}

async function leaveRoom({ toLobby = false, silent = false } = {}) {
  const state = store.get();
  if (state.room?.status === 'playing' && state.game?.status === 'playing') {
    toasts.info('对局进行中，请先认输或等待结束');
    return;
  }
  if (!silent) {
    const ok = await dialogs.confirm('退出房间', '确定离开当前房间吗？', { okText: '退出' });
    if (!ok) return;
  }
  try {
    await api.command('room.leave');
  } catch (error) {
    if (error.code !== 'ROOM_NOT_FOUND') handleError(error);
  }
  store.set({ room: null, game: null, view: toLobby ? 'lobby' : 'lobby', negotiation: null });
  emptyBoardView();
  views.render();
}

async function sendChat(text, target) {
  const state = store.get();
  if (!state.room) return;
  if (!text.trim()) return;
  try {
    await api.command('chat.send', { text: text.trim() });
  } catch (error) {
    handleError(error);
  }
}

async function requestNegotiation(kind) {
  const state = store.get();
  const game = state.game;
  if (!game || game.status !== 'playing' || !game.myColor) return;
  if (state.negotiation) return toasts.info('请先处理当前协商');
  try {
    const result = await api.command('negotiate.request', { kind });
    store.set({ negotiation: { mode: 'pending', ...result } });
    views.render();
  } catch (error) {
    handleError(error);
  }
}

async function requestRematch() {
  const state = store.get();
  if (!state.game || state.game.status !== 'ended' || !state.game.myColor) return;
  if (state.negotiation?.kind === 'rematch' && state.negotiation.mode === 'pending') return;
  try {
    const result = await api.command('negotiate.request', { kind: 'rematch' });
    store.set({ negotiation: { mode: 'pending', ...result } });
    views.render();
  } catch (error) {
    handleError(error);
  }
}

async function resign() {
  const state = store.get();
  if (!state.game || state.game.status !== 'playing' || !state.game.myColor) return;
  const ok = await dialogs.confirm('认输', '确定认输吗？这局将判定你为负方。', { okText: '认输', danger: true });
  if (!ok) return;
  try {
    await api.command('game.resign');
  } catch (error) {
    handleError(error);
  }
}

async function toggleAssist() {
  const state = store.get();
  const game = state.game;
  if (!game || game.status !== 'playing' || !game.myColor) return;
  const enabled = Boolean(game.ai?.[game.myColor]?.enabled);
  if (!enabled) {
    const ok = await dialogs.confirm(
      '开启 AI 托管',
      '开启后 AI 会代替你落子，对手能看到「AI 托管中」标记。你随时可以收回控制权。',
      { okText: '开启托管' },
    );
    if (!ok) return;
  }
  try {
    await api.command('game.assist', {
      enabled: !enabled,
      difficulty: game.ai?.[game.myColor]?.difficulty || 'normal',
    });
  } catch (error) {
    handleError(error);
  }
}

async function negotiationAccept() {
  const state = store.get();
  const negotiation = state.negotiation;
  if (!negotiation) return;
  try {
    if (negotiation.mode === 'incoming') {
      await api.command('negotiate.reply', { kind: negotiation.kind, accept: true });
      store.set({ negotiation: null });
    }
    views.render();
  } catch (error) {
    handleError(error);
  }
}

async function negotiationReject() {
  const state = store.get();
  const negotiation = state.negotiation;
  if (!negotiation) return;
  try {
    if (negotiation.mode === 'incoming') {
      await api.command('negotiate.reply', { kind: negotiation.kind, accept: false });
    } else {
      await api.command('negotiate.cancel', { kind: negotiation.kind });
    }
    store.set({ negotiation: null });
    views.render();
  } catch (error) {
    handleError(error);
  }
}

function openReplay(recordArg = null) {
  const state = store.get();
  const record = recordArg || state.game?.record || loadLastRecord();
  if (!record || !record.moves?.length) {
    toasts.info('还没有可复盘的棋谱');
    return;
  }
  replay.load(record);
  store.set({ view: 'replay', replay: { record, cursor: 0, total: record.moves.length, playing: false } });
  views.render();
}

function closeReplay() {
  replay.stop();
  const state = store.get();
  store.set({ view: state.game ? 'game' : 'lobby', replay: null });
  views.render();
}

async function exitSpectate() {
  try {
    await api.command('spectate.leave');
  } catch (error) {
    if (error.code !== 'SPECTATE_NOT_FOUND') handleError(error);
  }
  store.set({ game: null, spectating: null, room: null, view: 'lobby', negotiation: null });
  emptyBoardView();
  views.render();
}

function handleBoardPoint(x, y) {
  const state = store.get();
  const game = state.game;
  if (state.view !== 'game' || !game) return;
  if (game.status !== 'playing') return;
  if (!game.myColor) return toasts.info('观战模式不能落子');
  if (game.turn !== game.myColor) return toasts.info('还没轮到你');
  if (game.ai?.[game.myColor]?.enabled) return toasts.info('AI 托管中，点击棋盘不会落子');
  if (state.pendingAction) return toasts.info('请稍候…');
  if (!board.isEmpty(x, y)) return;

  const forbidden = board.forbiddenAt(x, y);
  const submit = async () => {
    store.set({ pendingAction: 'move' });
    const seqBefore = game.seq;
    try {
      await api.command('game.move', { x, y });
      setTimeout(() => {
        const current = store.get();
        if (current.pendingAction === 'move' && current.game?.seq === seqBefore) {
          store.set({ pendingAction: null });
          refreshState();
        }
      }, 2500);
    } catch (error) {
      store.set({ pendingAction: null });
      handleError(error);
    }
  };

  if (forbidden) {
    const label = FORBIDDEN_LABEL[forbidden] || '禁手';
    dialogs
      .confirm('禁手警告', `此处是${label}。落子将被判负，确定还要落子吗？`, {
        okText: '仍然落子',
        cancelText: '取消',
        danger: true,
      })
      .then((ok) => {
        if (ok) submit();
      });
    return;
  }
  submit();
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

async function refreshState() {
  if (!api.token) return;
  try {
    const snapshot = await api.resume();
    if (snapshot) applySnapshot(snapshot, { silent: true });
  } catch {
    /* transport will surface connection problems */
  }
}

function handleError(error) {
  console.error(error);
  if (error?.status === 401 || error?.code === 'UNAUTHORIZED') {
    handleFatal({ reason: 'unauthorized' });
    return;
  }
  if (error?.code === 'NETWORK') {
    toasts.error('网络连接失败，正在等待重连');
    return;
  }
  toasts.error(error?.message || '操作失败');
  if (['GAME_OVER', 'NOT_IN_GAME', 'SESSION_EXPIRED', 'SPECTATE_NOT_FOUND'].includes(error?.code)) {
    refreshState();
  }
}
