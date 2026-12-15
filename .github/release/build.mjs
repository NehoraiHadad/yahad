import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chooseVersion, isVersion, resolveInputs, stageUnsigned, windowsNames } from '../../scripts/release-windows.mjs';

const repo = process.cwd();
const version = JSON.parse(readFileSync('package.json')).version;
const latest = execFileSync('gh', ['api', 'repos/NehoraiHadad/yahad/releases/latest', '--jq', '.tag_name'], { encoding: 'utf8' }).trim();
if (!isVersion(version) || !latest.startsWith('v')) throw Error('Invalid release identity');
if (process.env.PUBLISH === 'true') {
  chooseVersion(version, latest.slice(1), version);
  if (process.env.CONFIRM !== version) throw Error('Confirm the exact version committed on main');
}
const inputs = resolveInputs(repo, { 'node-dir': process.env.NODE_DIRECTORY, dotnet: process.env.DOTNET_EXE });
const files = await stageUnsigned({ repo, root: resolve('.local/release'), inputs, latest: latest.slice(1) });
const hashes = {};
for (const file of files) hashes[file.name] = createHash('sha256').update(readFileSync(file.path)).digest('hex');
const manifest = readFileSync(resolve('.local/release/assets', windowsNames(version).manifest));
if (JSON.parse(manifest).sourceCommit !== process.env.GITHUB_SHA) throw Error('Source mismatch');
appendFileSync(process.env.GITHUB_OUTPUT, [
  'manifest=' + manifest.toString('base64'), 'hashes=' + JSON.stringify(hashes),
  'version=' + version, 'latest=' + latest, ''
].join('\n'));
appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['## Yahad ' + version, process.env.GITHUB_SHA,
  'Review the source and these SHA-256 digests before approval.', '~~~', JSON.stringify(hashes, null, 2), '~~~', ''].join('\n'));
