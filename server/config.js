import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = path.resolve(here, '..');
export const CLIENT_DIR = path.join(ROOT_DIR, 'client');
export const SHARED_DIR = path.join(ROOT_DIR, 'shared');

export const SERVER_VERSION = '1.4.1';
export const SERVER_NAME = 'gomoku-l3-http';
export const PORT = Number(process.env.PORT || 8080);
export const HOST = process.env.HOST || '0.0.0.0';

export const MAX_BODY_BYTES = 32 * 1024;
export const SSE_RETRY_MS = 3_000;
export const POLL_WAIT_MS = 20_000;
export const TICK_MS = 200;
export const PRESENCE_CHECK_MS = 5_000;
export const SESSION_CLEANUP_MS = 10 * 60 * 1000;
export const ROOM_IDLE_CLEANUP_MS = 60 * 60 * 1000;
export const STREAM_TICKET_TTL_MS = 120_000;
export const MAX_COMMANDS_PER_10S = 60;
export const MAX_CHAT_PER_10S = 8;
export const MIN_CHAT_GAP_MS = 500;
export const NICKNAME_MAX = 24;
export const ROOM_NAME_MAX = 24;

export const STARTED_AT = Date.now();
