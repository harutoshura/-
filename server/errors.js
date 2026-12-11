import { ERROR_MESSAGES } from '../shared/constants.js';

export class AppError extends Error {
  constructor(code, status = 400, message = null) {
    super(message || ERROR_MESSAGES[code] || code);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

export function assert(condition, code, status = 400, message = null) {
  if (!condition) throw new AppError(code, status, message);
}

export function errorPayload(error) {
  return {
    code: error.code || 'SERVER_ERROR',
    message: error.message || ERROR_MESSAGES.SERVER_ERROR,
  };
}
