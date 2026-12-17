import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('../../server/node_modules/typescript');

export function loadPureTypeScript(file) {
  const source = fs.readFileSync(file, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const result = { exports: {} };
  new Function('module', 'exports', 'require', output)(result, result.exports, () => {
    throw new Error('Pure test module must not load external dependencies');
  });
  return result.exports;
}
