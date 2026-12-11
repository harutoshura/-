import {
  AI_DIFFICULTIES,
  FORBIDDEN_LABEL,
  RESULT_REASON_LABEL,
  TIME_CONTROLS,
} from '/shared/constants.js';
import { coordLabel } from '/shared/rules.js';
import { loadLastRecord } from '../config.js';
import { $, clear, el, formatAgo, formatMoveTime, setText, show } from './dom.js';

const TABS = ['moves', 'chat'];

function fillSelect(select, items, { valueKey = 'id', labelKey = 'label' } = {}) {
  if (!select) return;
  select.replaceChildren();
  for (const item of items) {
    const option = document.createElement('option');
    option.value = item[valueKey];
    option.textContent = typeof item[labelKey] === 'function' ? item[labelKey]() : item[labelKey];
    select.append(option);
  }
}

function fillTimeSelect(select) {
  if (!select) return;
  select.replaceChildren();
  for (const item of TIME_CONTROLS) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = `${item.label} · ${item.short}`;
    select.append(option);
  }
}

function playerColorOf(game, color) {
  return game?.players?.[color] || null;
}

function colorLabel(color) {
  if (color === 'black') return '黑棋';
  if (color === 'white') return '白棋';
  return '';
}

export class Views {
  constructor({ getState, handlers, boardView, replayView, replay, clock }) {
    this.getState = getState;
    this.handlers = handlers;
    this.boardView = boardView;
    this.replayView = replayView;
    this.replay = replay;
    this.clock = clock;
    this.currentTab = 'moves';
    this.lastChatCount = -1;
    this.lastMoveCount = -1;
    this.settingsOpen = false;
    this.bind();
    this.populate();
  }

  populate() {
    fillTimeSelect($('#quick-tc'));
    fillTimeSelect($('#practice-tc'));
    fillTimeSelect($('#room-tc'));
    fillSelect($('#practice-difficulty'), AI_DIFFICULTIES);
    $('#quick-tc').value = 'standard';
    $('#practice-tc').value = 'standard';
    $('#room-tc').value = 'standard';
    $('#practice-difficulty').value = 'normal';
  }

  bind() {
    const h = this.handlers;
    $('#btn-quick')?.addEventListener('click', () => h.quickMatch($('#quick-tc').value));
    $('#btn-cancel-queue')?.addEventListener('click', () => h.cancelQueue());
    $('#btn-practice')?.addEventListener('click', () =>
      h.startPractice({
        color: $('#practice-color').value,
        difficulty: $('#practice-difficulty').value,
        timeControlId: $('#practice-tc').value,
      }),
    );
    $('#btn-create-room')?.addEventListener('click', () =>
      h.createRoom({ name: $('#room-name').value, timeControlId: $('#room-tc').value }),
    );
    $('#btn-refresh-rooms')?.addEventListener('click', () => h.refreshRooms());
    $('#btn-refresh-games')?.addEventListener('click', () => h.refreshGames());
    $('#nav-lobby')?.addEventListener('click', () => h.goLobby());
    $('#nav-spectate')?.addEventListener('click', () => h.goSpectate());
    $('#btn-settings')?.addEventListener('click', () => this.openSettings());
    $('#btn-game-settings')?.addEventListener('click', () => this.openSettings());
    $('#btn-settings-close')?.addEventListener('click', () => this.closeSettings());
    $('#btn-nickname')?.addEventListener('click', () => h.openNickname());
    $('#btn-sound')?.addEventListener('click', () => h.toggleSound());
    $('#btn-save-nickname')?.addEventListener('click', () => h.saveNickname($('#setting-nickname').value));
    $('#btn-simulate-drop')?.addEventListener('click', () => h.simulateDrop());
    $('#btn-force-reconnect')?.addEventListener('click', () => h.forceReconnect());

    $('#btn-copy-room')?.addEventListener('click', () => h.copyInvite());
    $('#btn-room-leave')?.addEventListener('click', () => h.leaveRoom());
    $('#room-chat-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#room-chat-input');
      const text = input.value.trim();
      if (text) h.sendChat(text, 'room');
      input.value = '';
    });

    $('#tab-moves')?.addEventListener('click', () => this.switchTab('moves'));
    $('#tab-chat')?.addEventListener('click', () => this.switchTab('chat'));
    $('#game-chat-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('#game-chat-input');
      const text = input.value.trim();
      if (text) h.sendChat(text, 'game');
      input.value = '';
    });

    $('#btn-undo')?.addEventListener('click', () => h.requestNegotiation('undo'));
    $('#btn-draw')?.addEventListener('click', () => h.requestNegotiation('draw'));
    $('#btn-resign')?.addEventListener('click', () => h.resign());
    $('#btn-assist')?.addEventListener('click', () => h.toggleAssist());
    $('#btn-exit-spectate')?.addEventListener('click', () => h.exitSpectate());
    $('#btn-negotiation-accept')?.addEventListener('click', () => h.negotiationAccept());
    $('#btn-negotiation-reject')?.addEventListener('click', () => h.negotiationReject());
    $('#btn-rematch')?.addEventListener('click', () => h.requestRematch());
    $('#btn-replay')?.addEventListener('click', () => h.openReplay());
    $('#btn-game-lobby')?.addEventListener('click', () => h.goLobby());
    $('#btn-reconnect-now')?.addEventListener('click', () => h.forceReconnect());

    $('#replay-first')?.addEventListener('click', () => this.replay.first());
    $('#replay-prev')?.addEventListener('click', () => this.replay.prev());
    $('#replay-next')?.addEventListener('click', () => this.replay.next());
    $('#replay-last')?.addEventListener('click', () => this.replay.last());
    $('#replay-play')?.addEventListener('click', () => this.replay.togglePlay());
    $('#replay-slider')?.addEventListener('input', (event) => this.replay.jump(Number(event.target.value)));
    $('#replay-speed')?.addEventListener('change', (event) => this.replay.setSpeed(Number(event.target.value)));
    $('#replay-export-json')?.addEventListener('click', () => this.replay.exportJson());
    $('#replay-export-sgf')?.addEventListener('click', () => this.replay.exportSgf());
    $('#replay-close')?.addEventListener('click', () => h.closeReplay());

    for (const id of ['setting-skin', 'setting-coords', 'setting-move-numbers', 'setting-animations', 'setting-forbidden', 'setting-sound', 'setting-volume']) {
      $(`#${id}`)?.addEventListener('change', () => h.settingsChanged(this.readSettings()));
    }
    $('#setting-volume')?.addEventListener('input', () => h.settingsChanged(this.readSettings()));
    $('#setting-debug')?.addEventListener('change', () => h.settingsChanged(this.readSettings()));

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.settingsOpen) this.closeSettings();
      const state = this.getState();
      if (state.view !== 'game' || !state.game) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === 'ArrowLeft') this.switchTab('moves');
      if (event.key === 'ArrowRight') this.switchTab('chat');
    });
  }

  readSettings() {
    const current = this.getState().settings;
    return {
      ...current,
      skin: $('#setting-skin').value,
      coords: $('#setting-coords').checked,
      moveNumbers: $('#setting-move-numbers').checked,
      animations: $('#setting-animations').checked,
      forbiddenHints: $('#setting-forbidden').checked,
      sound: $('#setting-sound').checked,
      volume: Number($('#setting-volume').value),
      debug: $('#setting-debug').checked,
    };
  }

  openSettings() {
    this.settingsOpen = true;
    const state = this.getState();
    const settings = state.settings;
    $('#setting-nickname').value = state.session?.nickname || '';
    $('#setting-skin').value = settings.skin;
    $('#setting-coords').checked = settings.coords;
    $('#setting-move-numbers').checked = settings.moveNumbers;
    $('#setting-animations').checked = settings.animations;
    $('#setting-forbidden').checked = settings.forbiddenHints;
    $('#setting-sound').checked = settings.sound;
    $('#setting-volume').value = String(settings.volume);
    $('#setting-debug').checked = settings.debug;
    $('#debug-log').classList.toggle('hidden', !settings.debug);
    $('#server-info').textContent = state.server
      ? `服务器 ${state.server.version} · ${location.host} · 心跳 ${state.server.heartbeatMs / 1000}s · 宽限 ${Math.round(state.server.reconnectGraceMs / 1000)}s`
      : '服务器：连接中';
    $('#settings-drawer').classList.remove('hidden');
    this.renderDebug();
  }

  closeSettings() {
    this.settingsOpen = false;
    $('#settings-drawer').classList.add('hidden');
  }

  renderDebug() {
    const state = this.getState();
    const log = $('#debug-log');
    if (!log) return;
    log.classList.toggle('hidden', !state.settings.debug);
    log.textContent = (state.debugLines || []).slice(-60).join('\n') || '暂无日志';
  }

  switchTab(tab) {
    if (!TABS.includes(tab)) return;
    this.currentTab = tab;
    $('#tab-moves').classList.toggle('active', tab === 'moves');
    $('#tab-chat').classList.toggle('active', tab === 'chat');
    $('#panel-moves').classList.toggle('hidden', tab !== 'moves');
    $('#panel-chat').classList.toggle('hidden', tab !== 'chat');
    if (tab === 'chat') this.scrollChat('#game-chat-list');
  }

  render() {
    const state = this.getState();
    document.body.dataset.skin = state.settings.skin;
    this.renderTopbar(state);
    this.renderViews(state);
    if (state.view === 'lobby') this.renderLobby(state);
    if (state.view === 'room') this.renderRoom(state);
    if (state.view === 'game') this.renderGame(state);
    if (state.view === 'replay') this.renderReplay(state);
    if (this.settingsOpen) this.renderDebug();
  }

  renderTopbar(state) {
    setText($('#nickname-text'), state.session?.nickname || '棋友');
    setText($('#online-count'), `${state.lobby?.online || 0} 人在线`);
    setText($('#queue-count'), `匹配 ${state.lobby?.queued || 0}`);
    const pill = $('#conn-pill');
    const conn = state.connection;
    pill.dataset.state = conn;
    const labels = {
      connecting: '连接中',
      online: state.transportMode === 'poll' ? '兼容模式' : '已连接',
      reconnecting: '重连中',
      offline: '已断开',
      replaced: '已被接管',
    };
    setText($('#conn-text'), labels[conn] || '连接中');
    $('#btn-sound')?.setAttribute('aria-pressed', state.settings.sound ? 'true' : 'false');
    $('#btn-sound')?.setAttribute('data-off', state.settings.sound ? 'false' : 'true');
    $('#nav-lobby')?.classList.toggle('active', state.view === 'lobby' || state.view === 'room');
    $('#nav-spectate')?.classList.toggle('active', state.view === 'game' && !state.game?.myColor);
  }

  renderViews(state) {
    show($('#view-lobby'), state.view === 'lobby');
    show($('#view-room'), state.view === 'room');
    show($('#view-game'), state.view === 'game');
    show($('#view-replay'), state.view === 'replay');
  }

  renderLobby(state) {
    const lobby = state.lobby;
    setText($('#hero-online'), lobby?.online || 0);
    setText($('#hero-games'), lobby?.games?.length || 0);
    setText($('#server-version'), state.server ? `服务端 v${state.server.version}` : '服务端连接中');
    const busy = !state.session || state.connection === 'offline' || Boolean(state.queue?.queued) || Boolean(state.game) || Boolean(state.room);
    $('#btn-quick').disabled = busy;
    $('#btn-practice').disabled = busy || state.connection !== 'online';
    $('#btn-create-room').disabled = busy || state.connection !== 'online';
    const queueState = $('#queue-state');
    queueState.classList.toggle('hidden', !state.queue?.queued);
    if (state.queue?.queued) {
      setText($('#queue-text'), `正在寻找对手… ${state.queue.position ? `第 ${state.queue.position} 位` : ''}`);
      $('#btn-quick').textContent = '匹配中';
    } else {
      $('#btn-quick').textContent = '开始匹配';
    }

    const roomList = $('#room-list');
    const rooms = lobby?.rooms || [];
    roomList.replaceChildren();
    for (const room of rooms) {
      const button = el('button', {
        className: 'btn tiny primary',
        text: '加入',
        attrs: { type: 'button' },
      });
      button.addEventListener('click', () => this.handlers.joinRoom(room.id));
      roomList.append(
        el(
          'li',
          { className: 'room-item' },
          el(
            'div',
            { className: 'room-item-main' },
            el('strong', { text: room.name || '未命名房间' }),
            el('small', {
              text: `${room.host?.nickname || '房主'} · ${room.timeControl?.short || ''} · ${room.id}`,
            }),
          ),
          el('span', { className: 'mini-tag', text: '等待中' }),
          button,
        ),
      );
    }
    show($('#room-empty'), rooms.length === 0);

    const spectateList = $('#spectate-list');
    const games = lobby?.games || [];
    spectateList.replaceChildren();
    for (const game of games) {
      const button = el('button', {
        className: 'btn tiny ghost',
        text: '旁观',
        attrs: { type: 'button' },
      });
      button.addEventListener('click', () => this.handlers.spectate(game.id));
      spectateList.append(
        el(
          'li',
          { className: 'watch-item' },
          el(
            'div',
            { className: 'watch-item-main' },
            el('strong', {
              text: `${game.players?.black?.nickname || '黑方'} vs ${game.players?.white?.nickname || '白方'}`,
            }),
            el('small', {
              text: `${game.seq || 0} 手 · ${game.spectatorCount || 0} 人旁观 · ${game.timeControl?.short || ''}`,
            }),
          ),
          button,
        ),
      );
    }
    show($('#spectate-empty'), games.length === 0);

    const recent = $('#recent-record');
    const record = loadLastRecord();
    recent.replaceChildren();
    if (!record) {
      recent.append(el('p', { className: 'empty-hint', text: '还没有棋谱。下完一局后会自动保存。' }));
    } else {
      const result = record.result || {};
      const resultText =
        result.status === 'draw'
          ? '和棋'
          : result.status === 'abort'
            ? '中止'
            : `${result.winner === 'black' ? '黑胜' : '白胜'} · ${RESULT_REASON_LABEL[result.reason] || result.reason || ''}`;
      const replayButton = el('button', { className: 'btn tiny ghost', text: '复盘', attrs: { type: 'button' } });
      replayButton.addEventListener('click', () => this.handlers.openReplay(record));
      recent.append(
        el(
          'div',
          { className: 'record-item' },
          el('strong', { text: `${record.players?.black?.nickname || '黑方'} vs ${record.players?.white?.nickname || '白方'}` }),
          el('small', { text: `${record.moves?.length || 0} 手 · ${resultText} · ${formatAgo(record.endedAt || Date.now())}` }),
          el('div', { className: 'record-actions' }, replayButton),
        ),
      );
    }
  }

  renderRoom(state) {
    const room = state.room;
    if (!room) return;
    setText($('#room-display-name'), room.name || '房间');
    setText($('#room-code'), room.id);
    setText($('#room-black-name'), room.players?.black?.nickname || '等待中');
    setText($('#room-white-name'), room.players?.white?.nickname || '等待对手…');
    setText($('#room-tc-label'), room.timeControl?.short || '—');
    setText($('#room-status'), room.status === 'waiting' ? '等待对手加入' : room.status === 'playing' ? '对局进行中' : '对局结束');
    show($('#room-waiting'), room.status === 'waiting');
    this.renderChat($('#room-chat-list'), room.chat || [], state.session?.nickname, room.id);
  }

  renderGame(state) {
    const game = state.game;
    if (!game) return;
    const myColor = game.myColor;
    const opponentColor = myColor === 'black' ? 'white' : myColor === 'white' ? 'black' : 'white';
    const topColor = myColor ? opponentColor : 'black';
    const bottomColor = myColor || 'white';
    const top = playerColorOf(game, topColor);
    const bottom = playerColorOf(game, bottomColor);
    const spectator = !myColor;
    const playing = game.status === 'playing';

    this.renderPlayerBar({
      prefix: 'opponent',
      color: topColor,
      player: top,
      active: playing && game.turn === topColor,
      spectator,
    });
    this.renderPlayerBar({
      prefix: 'my',
      color: bottomColor,
      player: bottom,
      active: playing && game.turn === bottomColor,
      spectator,
      isMe: Boolean(myColor),
    });

    const topAi = game.ai?.[topColor]?.enabled;
    const bottomAi = game.ai?.[bottomColor]?.enabled;
    const topAiBadge = $('#opponent-ai-badge');
    topAiBadge.classList.toggle('hidden', !topAi);
    topAiBadge.textContent = top?.isBot ? 'AI 棋手' : 'AI 托管中';
    const bottomAiBadge = $('#my-ai-badge');
    bottomAiBadge.classList.toggle('hidden', !bottomAi || spectator);
    bottomAiBadge.textContent = bottom?.isBot ? 'AI 棋手' : 'AI 托管中';

    $('#btn-undo').classList.toggle('hidden', spectator);
    $('#btn-draw').classList.toggle('hidden', spectator);
    $('#btn-resign').classList.toggle('hidden', spectator);
    $('#btn-assist').classList.toggle('hidden', spectator);
    $('#btn-exit-spectate').classList.toggle('hidden', !spectator);
    $('#btn-assist').textContent = game.ai?.[myColor]?.enabled ? '收回 AI' : 'AI 托管';
    $('#btn-assist').classList.toggle('primary', Boolean(game.ai?.[myColor]?.enabled));

    const canRequest = myColor && playing && !state.negotiation && !state.pendingAction;
    $('#btn-undo').disabled = !canRequest;
    $('#btn-draw').disabled = !canRequest;
    $('#btn-resign').disabled = !myColor || !playing;
    $('#btn-assist').disabled = !myColor || !playing;

    this.renderStatus(state, game, myColor);
    this.renderMoveList(state, game);
    this.renderChat($('#game-chat-list'), state.room?.chat || [], state.session?.nickname, state.room?.id || game.id);
    setText($('#spectator-count'), `${game.spectatorCount || 0} 人旁观`);
    setText($('#side-game-id'), game.id || '—');
    setText($('#side-transport'), state.transportMode === 'poll' ? 'HTTP 长轮询' : 'HTTP SSE');
    setText($('#move-count'), String(game.moves?.length || 0));
    setText($('#chat-count'), String((state.room?.chat || []).length));

    this.renderNegotiation(state, game, myColor);
    this.renderGameOver(state, game, myColor, spectator);
    this.renderConnectionOverlay(state, game);
    this.renderClocks(state, game, topColor, bottomColor);
    const chatInput = $('#game-chat-input');
    if (chatInput) chatInput.placeholder = spectator ? '和其他棋友聊聊…' : '和对手聊聊…';
  }

  renderPlayerBar({ prefix, color, player, active, spectator, isMe = false }) {
    const name = player?.nickname || (color === 'black' ? '黑方' : '白方');
    const isAi = Boolean(player?.isBot);
    setText($(`#${prefix}-name`), name);
    setText($(`#${prefix}-avatar`), color === 'black' ? '黑' : '白');
    $(`#${prefix}-avatar`).dataset.color = color;
    const bar = $(`#${prefix}-bar`);
    bar.classList.toggle('active', active);
    bar.dataset.color = color;
    const tags = [];
    if (!player?.online && !isAi) tags.push('断线');
    if (isMe) tags.push('你');
    if (spectator) tags.push('观战');
    const sub = tags.length ? tags.join(' · ') : active ? '行棋中' : '等待';
    setText($(`#${prefix}-sub`), sub);
    const aiBadge = $(`#${prefix}-ai-badge`);
    if (aiBadge) aiBadge.classList.add('hidden');
    const spectatorTag = $(`#${prefix}-spectator-tag`);
    if (spectatorTag) spectatorTag.classList.toggle('hidden', !spectator);
  }

  renderStatus(state, game, myColor) {
    const indicator = $('#turn-indicator');
    const text = $('#game-status-text');
    const hint = $('#control-hint');
    indicator.classList.remove('mine', 'thinking');
    let message = '';
    if (game.status !== 'playing') {
      message = this.resultText(game, myColor);
    } else if (state.negotiation) {
      message = state.negotiation.mode === 'pending' ? '等待对手回应…' : '对手发来协商请求';
    } else if (myColor) {
      const aiMine = game.ai?.[myColor]?.enabled;
      const aiOpp = game.ai?.[myColor === 'black' ? 'white' : 'black']?.enabled;
      if (game.turn === myColor) {
        indicator.classList.add(aiMine ? 'thinking' : 'mine');
        message = aiMine ? 'AI 正在思考…' : '轮到你落子';
      } else {
        if (aiOpp) indicator.classList.add('thinking');
        message = aiOpp ? '对手 AI 正在思考…' : '等待对手落子';
      }
    } else {
      indicator.classList.add('thinking');
      message = `${colorLabel(game.turn)}行棋中`;
    }
    setText(text, message);
    if (game.status !== 'playing') {
      setText(hint, '复盘可查看完整对局');
    } else if (state.negotiation) {
      setText(hint, state.negotiation.mode === 'incoming' ? '请在棋盘中央回应协商请求' : '等待对手回应协商请求');
    } else if (!myColor) {
      setText(hint, '观战模式 · 棋盘只读 · 可以在聊天区讨论');
    } else if (game.ai?.[myColor]?.enabled) {
      setText(hint, 'AI 托管中 · 点击棋盘不会落子 · 随时可以收回');
    } else if (game.turn === myColor) {
      const forbidden = this.boardView?.data?.forbidden;
      setText(hint, forbidden?.size ? '红叉为禁手点，落子将判负 · 点击交叉点落子' : '点击交叉点落子');
    } else {
      setText(hint, '等待对手落子');
    }
  }

  renderClocks(state, game, topColor, bottomColor) {
    const top = this.clock.display(topColor);
    const bottom = this.clock.display(bottomColor);
    setText($('#opponent-clock'), top.value);
    setText($('#opponent-clock-detail'), top.detail);
    $('#opponent-clock-box').classList.toggle('warning', top.warning);
    setText($('#my-clock'), bottom.value);
    setText($('#my-clock-detail'), bottom.detail);
    $('#my-clock-box').classList.toggle('warning', bottom.warning);
    $('#opponent-bar').classList.toggle('active', game.status === 'playing' && game.turn === topColor);
    $('#my-bar').classList.toggle('active', game.status === 'playing' && game.turn === bottomColor);
  }

  renderMoveList(state, game) {
    const list = $('#move-list');
    const moves = game.moves || [];
    const key = `${game.id}:${moves.length}`;
    if (list.dataset.count === key) return;
    list.dataset.count = key;
    list.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const move of moves) {
      fragment.append(
        el(
          'li',
          { className: move.n === moves.length ? 'current' : '' },
          el('span', { text: String(move.n).padStart(2, '0') }),
          el(
            'span',
            { className: 'mv-color' },
            el('i', { className: `mv-dot ${move.color}` }),
            el('span', { text: `${coordLabel(move.x, move.y)}` }),
          ),
          el('span', { className: 'mv-time', text: formatMoveTime(move.spentMs) }),
        ),
      );
    }
    list.append(fragment);
    $('#moves-note').classList.toggle('hidden', moves.length > 0);
    if (moves.length === 0) setText($('#moves-note'), '开局后这里会实时记录每一手。');
    list.scrollTop = list.scrollHeight;
  }

  renderChat(container, messages, selfNickname, key = '') {
    if (!container) return;
    const last = messages[messages.length - 1];
    const countKey = `${key}:${messages.length}:${last?.id || ''}`;
    if (container.dataset.count === countKey) return;
    container.dataset.count = countKey;
    container.replaceChildren();
    if (messages.length === 0) {
      container.append(el('div', { className: 'chat-empty', text: '还没有消息，说点什么吧。' }));
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const message of messages) {
      const classes = ['chat-msg'];
      if (message.role === 'system') classes.push('system');
      else if (message.role === 'spectator') classes.push('spectator');
      else if (message.nickname === selfNickname) classes.push('self');
      const meta = el(
        'div',
        { className: 'chat-meta' },
        el('span', { className: 'chat-author', text: message.nickname }),
        message.role === 'spectator' ? el('span', { className: 'chat-badge', text: '观战' }) : null,
        message.color ? el('span', { className: 'chat-badge', text: colorLabel(message.color) }) : null,
      );
      fragment.append(
        el(
          'div',
          { className: classes.join(' ') },
          message.role === 'system' ? null : meta,
          el('div', { className: 'chat-text', text: message.text }),
        ),
      );
    }
    container.append(fragment);
    container.scrollTop = container.scrollHeight;
  }

  scrollChat(selector) {
    const node = $(selector);
    if (node) node.scrollTop = node.scrollHeight;
  }

  renderNegotiation(state, game, myColor) {
    const banner = $('#negotiation-banner');
    const negotiation = state.negotiation;
    if (!negotiation || game.status !== 'playing') {
      banner.classList.add('hidden');
      return;
    }
    banner.classList.remove('hidden');
    const label = { undo: '悔棋', draw: '求和', rematch: '再来一局' }[negotiation.kind] || '协商';
    const accept = $('#btn-negotiation-accept');
    const reject = $('#btn-negotiation-reject');
    const remaining = Math.max(0, Math.ceil((negotiation.expiresAt - Date.now()) / 1000));
    if (negotiation.mode === 'incoming') {
      setText($('#negotiation-title'), `对手请求${label}`);
      setText($('#negotiation-text'), `${remaining} 秒内回应`);
      accept.textContent = '同意';
      reject.textContent = '拒绝';
      accept.classList.remove('hidden');
    } else {
      setText($('#negotiation-title'), `已发送${label}请求`);
      setText($('#negotiation-text'), `等待对手回应… ${remaining}s`);
      accept.classList.add('hidden');
      reject.textContent = '撤回';
    }
  }

  renderGameOver(state, game, myColor, spectator) {
    const overlay = $('#game-over');
    if (game.status === 'playing' || !game.result) {
      overlay.classList.add('hidden');
      return;
    }
    overlay.classList.remove('hidden');
    const result = game.result;
    let title = '';
    if (result.status === 'draw') title = '和棋';
    else if (result.status === 'abort') title = '对局中止';
    else if (spectator) title = `${result.winner === 'black' ? '黑方' : '白方'}获胜`;
    else title = result.winner === myColor ? '你赢了' : '你输了';
    setText($('#game-over-title'), title);
    setText($('#game-over-kicker'), spectator ? '观战结束' : '对局结束');
    setText($('#game-over-reason'), this.reasonText(game, myColor));
    const rematch = $('#btn-rematch');
    const replay = $('#btn-replay');
    const lobby = $('#btn-game-lobby');
    show(rematch, Boolean(myColor));
    show(replay, Boolean(game.record));
    show(lobby, true);
    if (state.negotiation?.kind === 'rematch' && state.negotiation?.mode === 'pending') {
      rematch.disabled = true;
      rematch.textContent = '等待对手…';
    } else {
      rematch.disabled = false;
      rematch.textContent = '再来一局';
    }
  }

  resultText(game, myColor) {
    const result = game.result;
    if (!result) return '对局结束';
    if (result.status === 'draw') return '和棋';
    if (result.status === 'abort') return '对局中止';
    if (myColor) return result.winner === myColor ? '你赢了' : '你输了';
    return `${result.winner === 'black' ? '黑方' : '白方'}获胜`;
  }

  reasonText(game, myColor) {
    const result = game.result;
    if (!result) return '';
    let text = RESULT_REASON_LABEL[result.reason] || result.reason || '';
    if (result.reason === 'forbidden') {
      const type = FORBIDDEN_LABEL[result.forbiddenType] || '禁手';
      if (result.violatorColor === myColor) text = `你因${type}判负`;
      else if (myColor) text = `对手因${type}判负`;
      else text = `${result.violatorColor === 'black' ? '黑方' : '白方'}因${type}判负`;
    } else if (result.reason === 'disconnect' && myColor) {
      text = result.winner === myColor ? '对手未能重连，你获胜' : '你未能及时重连';
    }
    return text;
  }

  renderConnectionOverlay(state, game) {
    const overlay = $('#reconnect-overlay');
    if (state.connection === 'online' || game.status !== 'playing') {
      overlay.classList.add('hidden');
      return;
    }
    overlay.classList.remove('hidden');
    const elapsed = state.reconnectStartedAt ? Math.floor((Date.now() - state.reconnectStartedAt) / 1000) : 0;
    const grace = state.graceEndsAtSelf ? Math.max(0, Math.ceil((state.graceEndsAtSelf - Date.now()) / 1000)) : null;
    setText($('#reconnect-text'), state.connection === 'replaced' ? '当前对局已在其他窗口打开' : '网络中断，正在尝试恢复对局…');
    setText($('#reconnect-countdown'), grace !== null ? `${grace}s` : `${elapsed}s`);
  }

  renderReplay(state) {
    const replay = state.replay;
    if (!replay?.record) return;
    const record = replay.record;
    setText($('#replay-title'), `${record.players?.black?.nickname || '黑方'} vs ${record.players?.white?.nickname || '白方'}`);
    setText($('#replay-result'), this.replay.resultText());
    setText($('#replay-step'), `${replay.cursor} / ${replay.total}`);
    $('#replay-slider').max = String(replay.total);
    $('#replay-slider').value = String(replay.cursor);
    $('#replay-play').textContent = replay.playing ? '暂停' : '播放';
    const list = $('#replay-move-list');
    const listKey = `${record.gameId || 'record'}:${replay.total}`;
    if (list.dataset.count !== listKey) {
      list.dataset.count = listKey;
      list.replaceChildren();
      for (const move of record.moves || []) {
        const li = el(
          'li',
          { className: move.n === replay.cursor ? 'current' : '' },
          el('span', { text: String(move.n).padStart(2, '0') }),
          el(
            'span',
            { className: 'mv-color' },
            el('i', { className: `mv-dot ${move.color}` }),
            el('span', { text: coordLabel(move.x, move.y) }),
          ),
          el('span', { className: 'mv-time', text: formatMoveTime(move.spentMs) }),
        );
        li.addEventListener('click', () => this.replay.jump(move.n));
        list.append(li);
      }
    } else {
      for (const li of list.children) li.classList.toggle('current', Number(li.firstChild?.textContent) === replay.cursor);
    }
    this.replayView.setData({
      grid: this.replay.board.grid,
      moves: this.replay.board.moves,
      lastMove: this.replay.board.lastMove,
      winLine: this.replay.board.winLine,
      forbidden: this.replay.board.forbidden,
      myColor: null,
      turn: this.replay.board.turn,
      status: 'replay',
      spectator: true,
    });
  }

  tick() {
    const state = this.getState();
    if (state.view !== 'game' || !state.game) return;
    const game = state.game;
    const myColor = game.myColor;
    const topColor = myColor ? (myColor === 'black' ? 'white' : 'black') : 'black';
    const bottomColor = myColor || 'white';
    this.renderClocks(state, game, topColor, bottomColor);
    this.renderNegotiation(state, game, myColor);
    this.renderConnectionOverlay(state, game);
    if (state.negotiation?.mode === 'incoming') {
      const remaining = Math.max(0, Math.ceil((state.negotiation.expiresAt - Date.now()) / 1000));
      setText($('#negotiation-text'), `${remaining} 秒内回应`);
    } else if (state.negotiation?.mode === 'pending') {
      const remaining = Math.max(0, Math.ceil((state.negotiation.expiresAt - Date.now()) / 1000));
      setText($('#negotiation-text'), `等待对手回应… ${remaining}s`);
    }
  }
}
