import { Buffer } from 'node:buffer';
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const usage = `Usage: npm run token:generate -- [options]

Options:
  --sub <value>     JWT subject (default: debug-user)
  --roles <list>    Comma-separated roles (default: user)
  --ttl <seconds>   Token lifetime in seconds (default: 99999999)
  --help            Show this help

Environment:
  JWT_PRIVATE_KEY_PATH  Path to the RSA private key (default: ./keys/jwt-private.pem)
  JWT_ISSUER            Optional issuer claim
  JWT_AUDIENCE          Optional audience claim`;

function fail(message) {
  console.error(`Error: ${message}`);
  console.error();
  console.error(usage);
  process.exit(1);
}

function main() {
  let parsed;

  try {
    parsed = parseArgs({
      options: {
        sub: { type: 'string', default: 'debug-user' },
        roles: { type: 'string', default: 'user' },
        ttl: { type: 'string', default: '99999999' },
        help: { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }

  const { values } = parsed;

  if (values.help) {
    console.log(usage);
    return;
  }

  const sub = values.sub.trim();

  if (sub.length === 0) {
    fail('--sub must not be empty');
  }

  const roles = values.roles
    .split(',')
    .map((role) => role.trim())
    .filter((role) => role.length > 0);

  if (roles.length === 0) {
    fail('--roles must contain at least one role');
  }

  const ttl = Number(values.ttl);

  if (!Number.isInteger(ttl) || ttl <= 0) {
    fail('--ttl must be a positive integer');
  }

  const privateKeyPath = resolve(process.env.JWT_PRIVATE_KEY_PATH ?? './keys/jwt-private.pem');
  let privateKey;

  try {
    privateKey = readFileSync(privateKeyPath, 'utf8');
  } catch {
    fail(`Cannot read private key: ${privateKeyPath}`);
  }

  const now = Math.floor(Date.now() / 1000);
  const payload = { sub, roles, iat: now, exp: now + ttl };

  if (process.env.JWT_ISSUER !== undefined) {
    payload.iss = process.env.JWT_ISSUER;
  }

  if (process.env.JWT_AUDIENCE !== undefined) {
    payload.aud = process.env.JWT_AUDIENCE;
  }

  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', typ: 'JWT' });
  const body = encode(payload);
  const signingInput = `${header}.${body}`;
  const signer = createSign('RSA-SHA256');

  signer.update(signingInput);
  signer.end();

  console.log(`${signingInput}.${signer.sign(privateKey).toString('base64url')}`);
}

main();
