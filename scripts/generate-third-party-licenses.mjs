import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const outputPath = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!outputPath) {
  process.stderr.write('Usage: node scripts/generate-third-party-licenses.mjs <output-file>\n');
  process.exit(2);
}

let command = 'corepack';
let commandArgs = ['pnpm', 'licenses', 'list', '--prod', '--json'];
if (process.platform === 'win32') {
  const corepackEntry = path.join(path.dirname(process.execPath), 'node_modules', 'corepack', 'dist', 'corepack.js');
  if (!fs.existsSync(corepackEntry)) throw new Error('Unable to locate the Corepack JavaScript entry point');
  command = process.execPath;
  commandArgs = [corepackEntry, ...commandArgs];
}
const result = spawnSync(command, commandArgs, {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024,
  windowsHide: true,
});
if (result.error || result.status !== 0) {
  throw result.error ?? new Error(result.stderr || 'Unable to enumerate production licenses');
}

const groups = JSON.parse(result.stdout);
const packagePaths = [];
for (const entries of Object.values(groups)) {
  if (!Array.isArray(entries)) continue;
  for (const entry of entries) {
    if (!entry || !Array.isArray(entry.paths)) continue;
    packagePaths.push(...entry.paths);
  }
}

const rootPrefix = `${root}${path.sep}`.toLowerCase();
const packages = new Map();
for (const rawPackagePath of packagePaths) {
  const packagePath = path.resolve(String(rawPackagePath));
  if (!packagePath.toLowerCase().startsWith(rootPrefix)) {
    throw new Error('License inventory returned a package outside the workspace');
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(packagePath, 'package.json'), 'utf8'));
  const key = `${manifest.name}@${manifest.version}`;
  if (packages.has(key)) continue;

  const licenseFiles = fs
    .readdirSync(packagePath, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /^(?:licen[cs]e|copying|notice)(?:[._-].*)?$/iu.test(entry.name),
    )
    .map((entry) => ({
      name: entry.name,
      text: fs.readFileSync(path.join(packagePath, entry.name), 'utf8').trim(),
    }))
    .filter((entry) => entry.text.length > 0);

  packages.set(key, {
    key,
    license: manifest.license ?? 'UNKNOWN',
    homepage: manifest.homepage ?? manifest.repository?.url ?? '',
    licenseFiles,
  });
}

const lines = [
  'THIRD-PARTY PRODUCTION DEPENDENCY LICENSES',
  '',
  'Generated from the pnpm lockfile and installed production dependency graph.',
  'Package-manager installation paths are intentionally omitted.',
  '',
];
for (const item of [...packages.values()].sort((a, b) => a.key.localeCompare(b.key))) {
  lines.push('='.repeat(80), item.key, `License: ${item.license}`);
  if (item.homepage) lines.push(`Source: ${item.homepage}`);
  if (item.licenseFiles.length === 0) {
    lines.push('', 'No standalone license file was included; see the package metadata above.', '');
    continue;
  }
  for (const licenseFile of item.licenseFiles) {
    lines.push('', `--- ${licenseFile.name} ---`, '', licenseFile.text, '');
  }
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, `${lines.join('\n')}\n`, 'utf8');
process.stdout.write(`Generated licenses for ${packages.size} production packages.\n`);
