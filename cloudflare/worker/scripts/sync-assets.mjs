import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const source = join(scriptDirectory, '../../../packages/gayatri-frontend/assets/gayatri.html');
const destination = join(scriptDirectory, '../public/app/gayatri.html');
await mkdir(dirname(destination), { recursive: true });
await copyFile(source, destination);
process.stdout.write(`Synced ${destination}\n`);
