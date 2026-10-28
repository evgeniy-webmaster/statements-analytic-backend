import { cp, glob, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const sourceRoot = 'src';
const outputRoot = 'dist';

for await (const file of glob('**/*.graphql', { cwd: sourceRoot })) {
  const source = join(sourceRoot, file);
  const destination = join(outputRoot, file);
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination);
}
