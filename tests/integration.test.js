import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.PORT = '0';
process.env.HOST = '127.0.0.1';

const { server, app } = await import('../server/index.js');
if (!server.listening) await once(server, 'listening');
const BASE = `http://127.0.0.1:${server.address().port}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 6000, interval = 100) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await fn();
    if (value) return value;
    await sleep(interval);
  }
  return null;
}

class Client {
  constructor(name) {
    this.name = name;
    this.token = '';
  }

  async hello() {
    const res = await fetch(`${BASE}/api/hello`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: this.name, clientVersion: '1.4.0' }),
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    this.token = body.token;
    this.id = body.state.session.id;
    return body.state;
  }

  async request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (options.body) headers['content-type'] = 'application/json';
    const res = await fetch(`${BASE}${path}`, { ...options, headers });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  async cmd(type, data = {}) {
    const { status, body } = await this.request('/api/command', {
      method: 'POST',
      body: JSON.stringify({ cmdId: crypto.randomUUID(), type, data }),
    });
    if (!body.ok) throw new Error(`${type}: ${body.error?.code} ${body.error?.message}`);
    return body.result;
  }

  async cmdError(type, data = {}) {
    const { status, body } = await this.request('/api/command', {
      method: 'POST',
      body: JSON.stringify({ cmdId: crypto.randomUUID(), type, data }),
    });
    return { status, body };
  }

  async state() {
    const { status, body } = await this.request('/api/session');
    assert.equal(status, 200, JSON.stringify(body));
    return body.state;
  }
}

async function newGame(timeControlId = 'blitz') {
  const a = new Client(`A${Math.random().toString(36).slice(2, 6)}`);
  const b = new Client(`B${Math.random().toString(36).slice(2, 6)}`);
  await a.hello();
  await b.hello();
  await a.cmd('queue.join', { timeControlId });
  await b.cmd('queue.join', { timeControlId });
  const started = await waitFor(async () => {
    const sa = await a.state();
    return sa.game ? { a, b, game: sa.game } : null;
  });
  assert.ok(started, 'game should start');
  const sa = await a.state();
  const sb = await b.state();
  const black = sa.game.myColor === 'black' ? a : b;
  const white = black === a ? b : a;
  const whiteState = black === a ? sb : sa;
  assert.equal(whiteState.game.myColor, 'white');
  return { a, b, black, white, game: sa.game, stateA: sa, stateB: sb };
}

async function play(black, white, blackPoints, whitePoints) {
  for (let i = 0; i < blackPoints.length; i += 1) {
    const [bx, by] = blackPoints[i];
    await black.cmd('game.move', { x: bx, y: by });
    if (whitePoints && whitePoints[i]) {
      const [wx, wy] = whitePoints[i];
      await white.cmd('game.move', { x: wx, y: wy });
    }
  }
}

test('quick match, moves, win, record', { concurrency: false }, async () => {
  const { a, b, black, white, game } = await newGame('blitz');
  await play(black, white, [[3, 7], [4, 7], [5, 7], [6, 7], [7, 7]], [[3, 8], [4, 8], [5, 8], [6, 8]]);
  const end = await waitFor(async () => {
    const state = await a.state();
    return state.game?.status === 'ended' ? state.game : null;
  });
  assert.ok(end);
  assert.equal(end.result.winner, 'black');
  assert.equal(end.result.reason, 'five');
  assert.equal(end.result.status, 'win');
  assert.equal(end.record.moves.length, 9);
  assert.equal(end.record.result.winner, 'black');

  const record = await a.request(`/api/record/${game.id}`);
  assert.equal(record.status, 200);
  assert.equal(record.body.record.moves.length, 9);

  const outside = await a.request('/api/session');
  assert.equal(outside.status, 200);
});

test('private room, chat, spectator and resignation', { concurrency: false }, async () => {
  const host = new Client('Host');
  const guest = new Client('Guest');
  const watcher = new Client('Watcher');
  await host.hello();
  await guest.hello();
  await watcher.hello();

  const created = await host.cmd('room.create', { name: '测试房', timeControlId: 'quick' });
  assert.equal(created.room.status, 'waiting');
  const joined = await guest.cmd('room.join', { roomId: created.room.id });
  assert.ok(joined.gameId);
  const started = await waitFor(async () => {
    const state = await host.state();
    return state.game?.status === 'playing' ? state : null;
  });
  assert.ok(started);

  await host.cmd('chat.send', { text: '房主说你好' });
  await guest.cmd('chat.send', { text: '客人也来了' });
  const hostState = await host.state();
  assert.ok(hostState.room.chat.some((message) => message.text === '房主说你好'));
  assert.ok(hostState.room.chat.some((message) => message.text === '客人也来了'));

  const gameId = hostState.game.id;
  await watcher.cmd('spectate.join', { gameId });
  const watchState = await watcher.state();
  assert.equal(watchState.spectating.id, gameId);
  assert.equal(watchState.spectating.myColor, null);

  const black = hostState.game.myColor === 'black' ? host : guest;
  const white = black === host ? guest : host;
  await black.cmd('game.move', { x: 7, y: 7 });
  await waitFor(async () => (await watcher.state()).spectating.seq === 1);
  const afterMove = await watcher.state();
  assert.equal(afterMove.spectating.seq, 1);

  await watcher.cmd('chat.send', { text: '这手不错' });
  const chatState = await host.state();
  assert.ok(chatState.room.chat.some((message) => message.text === '这手不错' && message.role === 'spectator'));

  await white.cmd('game.resign');
  const ended = await waitFor(async () => {
    const state = await host.state();
    return state.game?.status === 'ended' ? state : null;
  });
  assert.ok(ended);
  assert.equal(ended.game.result.reason, 'resign');
  assert.equal(ended.game.result.winner, 'black');
});

test('undo, draw and rematch negotiations', { concurrency: false }, async () => {
  const { a, b, black, white } = await newGame('quick');
  await black.cmd('game.move', { x: 7, y: 7 });
  await white.cmd('game.move', { x: 8, y: 8 });

  const undoRequest = await black.cmd('negotiate.request', { kind: 'undo' });
  assert.equal(undoRequest.kind, 'undo');
  const incoming = (await white.state()).game.negotiation;
  assert.ok(incoming);
  assert.equal(incoming.kind, 'undo');
  await white.cmd('negotiate.reply', { kind: 'undo', accept: true });
  const afterUndo = await waitFor(async () => {
    const state = await black.state();
    return state.game?.seq === 0 ? state : null;
  });
  assert.ok(afterUndo);
  assert.equal(afterUndo.game.turn, 'black');

  await black.cmd('negotiate.request', { kind: 'draw' });
  await white.cmd('negotiate.reply', { kind: 'draw', accept: true });
  const drawn = await waitFor(async () => {
    const state = await black.state();
    return state.game?.status === 'ended' ? state : null;
  });
  assert.ok(drawn);
  assert.equal(drawn.game.result.status, 'draw');
  assert.equal(drawn.game.result.reason, 'draw_agreed');

  await black.cmd('negotiate.request', { kind: 'rematch' });
  await white.cmd('negotiate.reply', { kind: 'rematch', accept: true });
  const rematch = await waitFor(async () => {
    const state = await black.state();
    return state.game?.status === 'playing' && state.game.id !== drawn.game.id ? state : null;
  });
  assert.ok(rematch);
  assert.equal(rematch.game.seq, 0);
  assert.notEqual(rematch.game.myColor, drawn.game.myColor);
});

test('practice game and bot auto-accept undo', { concurrency: false }, async () => {
  const player = new Client('练习者');
  await player.hello();
  const started = await player.cmd('practice.start', { color: 'black', difficulty: 'easy', timeControlId: 'blitz' });
  assert.equal(started.game.isPractice, true);
  assert.equal(started.game.players.white.isBot, true);
  assert.equal(started.game.turn, 'black');

  await player.cmd('game.move', { x: 7, y: 7 });
  const afterAI = await waitFor(async () => {
    const state = await player.state();
    return state.game?.seq >= 2 ? state : null;
  }, 5000);
  assert.ok(afterAI);
  assert.equal(afterAI.game.moves[1].color, 'white');

  await player.cmd('negotiate.request', { kind: 'undo' });
  const undone = await waitFor(async () => {
    const state = await player.state();
    return state.game?.seq === 0 ? state : null;
  }, 5000);
  assert.ok(undone);
  assert.equal(undone.game.negotiation, null);
});

test('online AI takeover moves on its own', { concurrency: false }, async () => {
  const { a, b, black, white } = await newGame('blitz');
  const blackState = await black.state();
  assert.equal(blackState.game.turn, 'black');
  await black.cmd('game.assist', { enabled: true, difficulty: 'easy' });
  const afterAI = await waitFor(async () => {
    const state = await black.state();
    return state.game?.seq >= 1 ? state : null;
  }, 6000);
  assert.ok(afterAI);
  assert.equal(afterAI.game.ai.black.enabled, true);
  assert.equal(afterAI.game.turn, 'white');
  const opponentState = await white.state();
  assert.equal(opponentState.game.ai.black.enabled, true);
  await black.cmd('game.assist', { enabled: false, difficulty: 'easy' });
  const off = await black.state();
  assert.equal(off.game.ai.black.enabled, false);
});

test('validation rejects wrong turn and occupied cells', { concurrency: false }, async () => {
  const { black, white } = await newGame('blitz');
  const wrongTurn = await white.cmdError('game.move', { x: 7, y: 7 });
  assert.equal(wrongTurn.status, 409);
  assert.equal(wrongTurn.body.error.code, 'NOT_YOUR_TURN');

  await black.cmd('game.move', { x: 7, y: 7 });
  const occupied = await white.cmdError('game.move', { x: 7, y: 7 });
  assert.equal(occupied.status, 400);
  assert.equal(occupied.body.error.code, 'CELL_OCCUPIED');

  const out = await white.cmdError('game.move', { x: 15, y: 3 });
  assert.equal(out.status, 400);
  assert.equal(out.body.error.code, 'OUT_OF_BOARD');
});

test('leaving an ended room keeps the opponent result and blocks rematch', { concurrency: false }, async () => {
  const { black, white } = await newGame('blitz');
  await black.cmd('game.resign');
  const ended = await waitFor(async () => {
    const state = await white.state();
    return state.game?.status === 'ended' ? state : null;
  });
  assert.ok(ended);

  await black.cmd('room.leave');
  const blackAfter = await black.state();
  assert.equal(blackAfter.room, null);
  assert.equal(blackAfter.game, null);

  const whiteAfter = await white.state();
  assert.equal(whiteAfter.game.status, 'ended');
  assert.equal(whiteAfter.game.result.reason, 'resign');
  assert.equal(whiteAfter.room.players.black, null);

  const rematch = await white.cmdError('negotiate.request', { kind: 'rematch' });
  assert.equal(rematch.status, 409);
  assert.equal(rematch.body.error.code, 'PEER_OFFLINE');

  await white.cmd('room.leave');
  const whiteDone = await white.state();
  assert.equal(whiteDone.room, null);
  assert.equal(whiteDone.game, null);
});

test('player rename is reflected in session and game snapshot', { concurrency: false }, async () => {
  const { black, white } = await newGame('blitz');
  await black.cmd('player.rename', { nickname: '新名字' });
  const blackState = await black.state();
  assert.equal(blackState.session.nickname, '新名字');
  const whiteState = await white.state();
  assert.equal(whiteState.game.players[blackState.game.myColor].nickname, '新名字');
});

after(async () => {
  app.stop();
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
});
