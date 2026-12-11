import http from 'node:http';
import os from 'node:os';

import { App } from './core/app.js';
import { AppError } from './errors.js';
import { applySecurityHeaders, readJsonBody, sendError, sendJson, sendText } from './http/respond.js';
import { serveStatic } from './http/static.js';
import { HOST, MAX_BODY_BYTES, PORT, SERVER_VERSION } from './config.js';

const app = new App();
app.start();

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.host === req.headers.host;
  } catch {
    return false;
  }
}

function requireSession(req, res) {
  const session = app.authenticate(req);
  if (!session) {
    sendError(res, 401, 'UNAUTHORIZED');
    return null;
  }
  return session;
}

function methodNotAllowed(res, allow) {
  res.setHeader('Allow', allow);
  sendError(res, 405, 'INVALID_REQUEST', '方法不允许');
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;

  if (pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      server: 'gomoku-l3-http',
      version: SERVER_VERSION,
      uptimeMs: Date.now() - app.startedAt,
      sessions: app.sessions.size,
      games: app.games.size,
    });
    return true;
  }

  if (pathname === '/api/hello') {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST'), true;
    if (!sameOrigin(req)) return sendError(res, 403, 'INVALID_REQUEST', '来源不被允许'), true;
    let body;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch (error) {
      sendError(res, error.message === 'body too large' ? 413 : 400, 'INVALID_REQUEST');
      return true;
    }
    const session = app.createSession({ nickname: body.nickname, clientVersion: body.clientVersion });
    sendJson(res, 200, {
      ok: true,
      token: session.token,
      session: { id: session.id, nickname: session.nickname, level: session.level },
      state: app.sessionState(session),
    });
    return true;
  }

  if (pathname === '/api/session') {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET'), true;
    const session = requireSession(req, res);
    if (!session) return true;
    sendJson(res, 200, { ok: true, state: app.sessionState(session) });
    return true;
  }

  if (pathname === '/api/stream-ticket') {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST'), true;
    if (!sameOrigin(req)) return sendError(res, 403, 'INVALID_REQUEST', '来源不被允许'), true;
    const session = requireSession(req, res);
    if (!session) return true;
    const ticket = app.issueTicket(session);
    sendJson(res, 200, { ok: true, ...ticket, serverNow: Date.now() });
    return true;
  }

  if (pathname === '/api/events') {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET'), true;
    const ticket = url.searchParams.get('ticket') || '';
    const session = app.sessionByTicket(ticket);
    if (!session) {
      sendText(res, 401, 'invalid ticket');
      return true;
    }
    const rawAfter = url.searchParams.get('after') ?? req.headers['last-event-id'];
    const after = rawAfter === null || rawAfter === undefined || rawAfter === '' ? null : Number(rawAfter);
    app.attachSse(req, res, session, Number.isFinite(after) ? after : null);
    return true;
  }

  if (pathname === '/api/poll') {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET'), true;
    const session = requireSession(req, res);
    if (!session) return true;
    const rawAfter = url.searchParams.get('after');
    const after = rawAfter === null ? 0 : Number(rawAfter);
    if (!Number.isFinite(after) || after < 0) {
      sendError(res, 400, 'INVALID_REQUEST');
      return true;
    }
    let closed = false;
    res.on('close', () => {
      if (!res.writableEnded) closed = true;
    });
    const payload = await app.poll(session, after);
    if (!closed && !res.writableEnded && !res.destroyed) {
      sendJson(res, 200, { ok: true, ...payload });
    }
    return true;
  }

  if (pathname === '/api/ping') {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST'), true;
    if (!sameOrigin(req)) return sendError(res, 403, 'INVALID_REQUEST', '来源不被允许'), true;
    const session = requireSession(req, res);
    if (!session) return true;
    sendJson(res, 200, {
      ok: true,
      serverNow: Date.now(),
      eventId: session.eventId,
      online: session.online,
    });
    return true;
  }

  if (pathname === '/api/command') {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST'), true;
    if (!sameOrigin(req)) return sendError(res, 403, 'INVALID_REQUEST', '来源不被允许'), true;
    const session = requireSession(req, res);
    if (!session) return true;
    let body;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch (error) {
      sendError(res, error.message === 'body too large' ? 413 : 400, 'INVALID_REQUEST');
      return true;
    }
    const type = typeof body.type === 'string' ? body.type : '';
    if (!type) {
      sendError(res, 400, 'INVALID_REQUEST', '缺少指令类型');
      return true;
    }
    try {
      const result = app.handleCommand(session, type, body.data && typeof body.data === 'object' ? body.data : {});
      sendJson(res, 200, { ok: true, result, serverNow: Date.now() });
    } catch (error) {
      if (error instanceof AppError) {
        sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message }, serverNow: Date.now() });
      } else {
        console.error('[command]', type, error);
        sendJson(res, 500, {
          ok: false,
          error: { code: 'SERVER_ERROR', message: '服务器开小差了' },
          serverNow: Date.now(),
        });
      }
    }
    return true;
  }

  const recordMatch = pathname.match(/^\/api\/record\/([A-Za-z0-9_-]+)$/);
  if (recordMatch) {
    if (req.method !== 'GET') return methodNotAllowed(res, 'GET'), true;
    const session = requireSession(req, res);
    if (!session) return true;
    const record = app.records.get(recordMatch[1]);
    if (!record) {
      sendError(res, 404, 'SPECTATE_NOT_FOUND', '棋谱不存在');
      return true;
    }
    sendJson(res, 200, { ok: true, record });
    return true;
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.statusCode = 400;
    res.end('Bad request');
    return;
  }

  try {
    if (url.pathname.startsWith('/api/')) {
      const handled = await handleApi(req, res, url);
      if (!handled) sendError(res, 404, 'INVALID_REQUEST', '接口不存在');
      return;
    }

    if (req.method === 'OPTIONS') {
      applySecurityHeaders(res);
      res.statusCode = 204;
      res.setHeader('Allow', 'GET, HEAD, POST, OPTIONS');
      res.end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'INVALID_REQUEST', '方法不允许');
      return;
    }

    const served = await serveStatic(req, res, url.pathname);
    if (!served) {
      applySecurityHeaders(res);
      sendText(res, 404, '页面不存在', 'text/plain; charset=utf-8');
    }
  } catch (error) {
    console.error('[http]', error);
    if (!res.headersSent) sendError(res, 500, 'SERVER_ERROR');
    else {
      try {
        res.end();
      } catch {
        /* ignore */
      }
    }
  }
});

server.on('clientError', (error, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});
server.on('error', (error) => {
  console.error('[server]', error);
});

server.listen(PORT, HOST, () => {
  const actualPort = server.address()?.port || PORT;
  console.log(`\n  五子棋 L3 服务已启动  v${SERVER_VERSION}`);
  console.log(`  Local:   http://localhost:${actualPort}`);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        console.log(`  Network: http://${entry.address}:${actualPort}`);
      }
    }
  }
  console.log('');
});

function shutdown() {
  console.log('\n  正在关闭服务…');
  app.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref?.();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { app, server };
