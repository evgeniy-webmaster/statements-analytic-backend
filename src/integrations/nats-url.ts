export interface NatsConnectionTarget {
  readonly servers: string;
  readonly user: string | undefined;
  readonly pass: string | undefined;
}

/**
 * Клиент NATS не разбирает учётные данные из `nats://user:pass@host`,
 * поэтому адрес разделяется на сервер и отдельные user/pass.
 */
export function parseNatsUrl(raw: string): NatsConnectionTarget {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return { servers: raw, user: undefined, pass: undefined };
  }

  const user = url.username.length === 0 ? undefined : decodeURIComponent(url.username);
  const pass = url.password.length === 0 ? undefined : decodeURIComponent(url.password);

  url.username = '';
  url.password = '';

  return { servers: `${url.protocol}//${url.host}`, user, pass };
}
