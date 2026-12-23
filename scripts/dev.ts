// Runs the API and the web app together, both reloading as files change.
import { spawn } from 'node:child_process';

const run = (args: string[]) => spawn(process.execPath, args, { stdio: 'inherit' });
const children = [
  run(['--disable-warning=ExperimentalWarning', '--watch', 'server/index.ts']),
  run(['node_modules/vite/bin/vite.js']),
];
const stop = () => children.forEach((child) => child.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((child) => child.on('exit', stop));
