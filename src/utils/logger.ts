import pino from 'pino';
import { existsSync, mkdirSync } from 'fs';
import { dirname } from 'path';

const logLevel = process.env.LOG_LEVEL || 'info';
const logPretty = process.env.LOG_PRETTY === 'true';
const logFile = process.env.LOG_FILE;

// Ensure log directory exists
if (logFile) {
  const logDir = dirname(logFile);
  if (!existsSync(logDir)) {
    mkdirSync(logDir, { recursive: true });
  }
}

const transport = logPretty
  ? {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    }
  : undefined;

export const logger = pino({
  level: logLevel,
  transport,
  base: {
    pid: undefined,
    hostname: undefined,
  },
  formatters: {
    level: (label) => ({ level: label }),
  },
});

export function createJobLogger(jobId: string): pino.Logger {
  return logger.child({ jobId });
}

export function createChannelLogger(channelSlug: string): pino.Logger {
  return logger.child({ channel: channelSlug });
}

export function createStageLogger(jobId: string, stage: string): pino.Logger {
  return logger.child({ jobId, stage });
}

export default logger;
