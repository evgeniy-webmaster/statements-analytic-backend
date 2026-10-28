import { generateKeyPairSync } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const keysDirectory = join(process.cwd(), 'keys');
const privateKeyPath = join(keysDirectory, 'jwt-private.pem');
const publicKeyPath = join(keysDirectory, 'jwt-public.pem');

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

await mkdir(keysDirectory, { recursive: true });

if (await fileExists(privateKeyPath)) {
  console.log(`JWT private key already exists: ${privateKeyPath}`);
  process.exit(0);
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

await writeFile(privateKeyPath, privateKey, { mode: 0o600 });
await writeFile(publicKeyPath, publicKey, { mode: 0o644 });

console.log(`Generated JWT RS256 keys in ${keysDirectory}`);
