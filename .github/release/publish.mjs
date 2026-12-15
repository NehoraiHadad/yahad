import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chooseVersion, windowsNames } from '../../scripts/release-windows.mjs';
import { verifyRelease } from '../../scripts/windows-release-key.mjs';

const repo = 'NehoraiHadad/yahad';
const digest = data => createHash('sha256').update(data).digest('hex');
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
const api = endpoint => JSON.parse(gh('api', 'repos/' + repo + '/' + endpoint));

export function checkDownload(dir, env) {
  const version = env.VERSION;
  const names = windowsNames(version);
  const expected = ['yachad-app.zip', 'yachad-release.json', 'yachad-updater.zip', 'yachad-updater.json',
    'Yahad.Setup.exe', names.setup, names.app, names.manifest].sort();
  const hashes = JSON.parse(env.HASHES);
  for (const list of [Object.keys(hashes), readdirSync(dir)]) {
    if (JSON.stringify(list.sort()) !== JSON.stringify(expected)) throw Error('Unexpected asset set');
  }
  for (const name of expected) {
    const path = join(dir, name);
    if (!lstatSync(path).isFile() || digest(readFileSync(path)) !== hashes[name]) throw Error('Asset mismatch ' + name);
  }
  const bytes = readFileSync(join(dir, names.manifest));
  if (!bytes.equals(Buffer.from(env.MANIFEST, 'base64'))) throw Error('Different signing input');
  return { hashes, bytes, names };
}

export function prepare(dir, env, spki) {
  const { VERSION: version, GITHUB_SHA: commit, LATEST: latest } = env;
  chooseVersion(version, latest.slice(1), version);
  const { hashes, bytes, names } = checkDownload(dir, env);
  const signature = Buffer.from(env.SIGNATURE, 'base64');
  const manifest = verifyRelease(spki, bytes, signature);
  if (!manifest || manifest.sourceCommit !== commit || manifest.version !== version) throw Error('Invalid signed release');
  writeFileSync(join(dir, names.signature), signature, { flag: 'wx' });
  hashes[names.signature] = digest(signature);
  return hashes;
}

export function verifyAssets(release, hashes) {
  if (release.assets.length !== Object.keys(hashes).length || Object.entries(hashes).some(([name, hash]) =>
    !release.assets.some(asset => asset.name === name && asset.state === 'uploaded' && asset.digest === 'sha256:' + hash)))
    throw Error('Published asset set or digest mismatch');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { VERSION: version, GITHUB_SHA: commit, LATEST: latest, ASSETS: dir } = process.env;
  const hashes = prepare(dir, process.env, readFileSync('installer/release-key.spki'));
  const tag = 'v' + version;
  function checkHead() {
    const branch = api('branches/main');
    if (!branch.protected || branch.commit.sha !== commit || api('releases/latest').tag_name !== latest)
      throw Error('Branch or release changed since build');
  }
  checkHead();
  const files = Object.keys(hashes).map(name => join(dir, name));
  gh('release', 'create', tag, ...files, '--repo', repo, '--draft', '--target', commit, '--title', 'Yahad ' + version, '--generate-notes');
  const matches = api('releases?per_page=100').filter(item => item.tag_name === tag && item.draft);
  if (matches.length !== 1) throw Error('Expected one draft for ' + tag);
  const id = matches[0].id;
  const draft = api('releases/' + id);
  if (!draft.draft || draft.prerelease || draft.target_commitish !== commit || draft.tag_name !== tag) throw Error('Draft mismatch');
  verifyAssets(draft, hashes);
  checkHead();
  // Creating the ref fails if the tag already exists. Never replace a tag or overwrite a release.
  gh('api', '--method', 'POST', 'repos/' + repo + '/git/refs', '-f', 'ref=refs/tags/' + tag, '-f', 'sha=' + commit);
  gh('api', '--method', 'PATCH', 'repos/' + repo + '/releases/' + id, '-F', 'draft=false', '-f', 'make_latest=true');
  const published = api('releases/latest');
  if (published.id !== draft.id || published.tag_name !== tag) throw Error('Check latest release');
  verifyAssets(published, hashes);
  console.log(published.html_url);
}
