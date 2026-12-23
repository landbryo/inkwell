// Builds the browser extension and packs it, for download from the web app and for the Chrome Web Store.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { build } from 'vite';

const root = join(import.meta.dirname, '..');
const outDir = join(root, 'dist-extension');

await build({
  configFile: false,
  root: join(root, 'extension'),
  base: './',
  build: {
    outDir,
    emptyOutDir: true,
    modulePreload: false,
    rolldownOptions: {
      input: { popup: join(root, 'extension/popup.html'), background: join(root, 'extension/background.ts') },
      output: { entryFileNames: '[name].js' },
    },
  },
});

/** A plain, uncompressed zip. The files are small, and this saves a dependency. */
function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const path = Buffer.from(name);
    // Shared by both headers: version 2.0, UTF-8 names, stored, dated 1 January 1980, checksum, sizes, name length.
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(0x0800, 2);
    about.writeUInt16LE(0x21, 8);
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(data.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(path.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(offset, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), about, path, data);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), about, place, path);
    offset += 30 + path.length + data.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

const files = readdirSync(outDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name)).sort()
  .map((path) => ({ name: path.slice(outDir.length + 1).replaceAll('\\', '/'), data: readFileSync(path) }));
writeFileSync(join(root, 'dist', 'inkwell-extension.zip'), zip(files));
