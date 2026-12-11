import fs from 'node:fs';
import path from 'node:path';

import { applySecurityHeaders } from './respond.js';
import { CLIENT_DIR, SHARED_DIR } from '../config.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function resolveInside(root, relative) {
  const target = path.resolve(root, relative);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return target;
}

function mapRequestPath(pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    return { root: CLIENT_DIR, relative: 'index.html' };
  }
  if (pathname === '/favicon.svg' || pathname === '/favicon.ico') {
    return { root: CLIENT_DIR, relative: pathname === '/favicon.svg' ? 'favicon.svg' : 'favicon.ico' };
  }
  if (pathname.startsWith('/css/')) return { root: CLIENT_DIR, relative: pathname.slice(1) };
  if (pathname.startsWith('/js/')) return { root: CLIENT_DIR, relative: pathname.slice(1) };
  if (pathname.startsWith('/assets/')) return { root: CLIENT_DIR, relative: pathname.slice(1) };
  if (pathname.startsWith('/shared/')) return { root: SHARED_DIR, relative: pathname.slice('/shared/'.length) };
  if (pathname.startsWith('/client/')) return { root: CLIENT_DIR, relative: pathname.slice('/client/'.length) };
  return null;
}

export async function serveStatic(req, res, pathname) {
  const mapped = mapRequestPath(pathname);
  if (!mapped) return false;

  let decoded;
  try {
    decoded = decodeURIComponent(mapped.relative);
  } catch {
    res.statusCode = 400;
    res.end('Bad request');
    return true;
  }
  if (decoded.includes('\0')) {
    res.statusCode = 400;
    res.end('Bad request');
    return true;
  }

  const target = resolveInside(mapped.root, decoded);
  if (!target) {
    res.statusCode = 403;
    res.end('Forbidden');
    return true;
  }

  let stat;
  try {
    stat = await fs.promises.stat(target);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;

  const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
  applySecurityHeaders(res);
  res.statusCode = 200;
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Last-Modified', stat.mtime.toUTCString());
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  await new Promise((resolve) => {
    const stream = fs.createReadStream(target);
    stream.on('error', () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
      resolve();
    });
    stream.on('end', resolve);
    stream.pipe(res);
  });
  return true;
}
