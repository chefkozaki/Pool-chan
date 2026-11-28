import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.logLevel,
  redact: {
    paths: [
      'token',
      'apiKey',
      'apiKeys',
      'secret',
      'password',
      'authorization',
      '*.token',
      '*.apiKey',
      '*.secret',
      '*.password',
      'headers.authorization',
    ],
    censor: '[REDACTED]',
  },
  formatters: {
    level: (label) => ({ level: label }),
  },
});
