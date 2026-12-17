const fs = require('node:fs');
const args = process.argv.slice(2);
if (!args.includes('--progress') || !args.includes('--progress-template')) process.exit(2);
const output = args[args.indexOf('-o') + 1].replace('%(ext)s', 'mp4');
fs.writeFileSync(output + '.part', Buffer.alloc(128));
process.stderr.write('VDM_PROGRESS:' + JSON.stringify({ formatId: 'video', progress: { status: 'downloading', downloaded_bytes: 128, total_bytes: 256, speed: 64 } }) + '\n');
setTimeout(() => {
  process.stderr.write('VDM_PROCESSING:"started"\n');
}, 800);
setTimeout(() => {
  fs.writeFileSync(output + '.part', Buffer.alloc(256));
  fs.renameSync(output + '.part', output);
  process.stdout.write(output + '\n');
}, 2000);
