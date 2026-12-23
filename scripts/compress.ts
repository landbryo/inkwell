// Saves compressed copies of the web app's scripts and styles, so the server never compresses them itself.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const dir = join(import.meta.dirname, '..', 'dist', 'assets');
for (const name of readdirSync(dir).filter((file) => /\.(js|css)$/.test(file))) {
  const data = readFileSync(join(dir, name));
  writeFileSync(join(dir, `${name}.br`), brotliCompressSync(data));
  writeFileSync(join(dir, `${name}.gz`), gzipSync(data, { level: 9 }));
}
