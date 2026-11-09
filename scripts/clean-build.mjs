import { lstat, realpath, rm } from 'node:fs/promises';
import path from 'node:path';

const root = await realpath(path.resolve(import.meta.dirname, '..'));
const output = path.join(root, 'dist');
const info = await lstat(output).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
if (info) {
  if (!info.isDirectory() || info.isSymbolicLink() || path.dirname(output) !== root || await realpath(output) !== output) {
    throw new Error('Refusing to clean a redirected build directory');
  }
  await rm(output, { recursive: true, force: true });
  console.log('Cleaned generated dist output');
}
