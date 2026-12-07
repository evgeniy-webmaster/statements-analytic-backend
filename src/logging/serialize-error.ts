import pino from 'pino';

export interface SerializedError {
  readonly type: string;
  readonly message: string;
  readonly stack: string;
  readonly [key: string]: unknown;
}

function parseJsonMessage(message: string): unknown {
  const trimmed = message.trim();
  const first = trimmed[0];

  if (first !== '{' && first !== '[') {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);

    return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function serializeError(error: Error): SerializedError {
  const record: Record<string, unknown> = { ...pino.stdSerializers.err(error) };
  const message = record.message;

  if (typeof message === 'string') {
    const parsed = parseJsonMessage(message);

    if (parsed !== undefined) {
      record.message = parsed;
    }
  }

  return record as unknown as SerializedError;
}
