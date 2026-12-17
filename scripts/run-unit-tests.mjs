import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const directory = path.join(import.meta.dirname, 'tests');
const files = fs.readdirSync(directory).filter(file => file.endsWith('.test.mjs')).sort().map(file => path.join(directory, file));
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', windowsHide: true });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
