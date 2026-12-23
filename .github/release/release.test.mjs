import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPolicy, reader } from './policy.mjs';
import { prepare, verifyAssets } from './publish.mjs';
import { verifyRelease } from '../../scripts/windows-release-key.mjs';
import { windowsNames } from '../../scripts/release-windows.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const workflow = readFileSync('.github/workflows/release.yml', 'utf8');
const pin = hash(readFileSync('installer/release-key.spki'));

test('production refuses unprotected or stale main, bypass, missing reviewers and extra refs', () => {
  const branch = { protected: true, commit: { sha: 'abc' } };
  const environment = { can_admins_bypass: false, deployment_branch_policy: { custom_branch_policies: true },
    protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 106696390 } }] }] };
  const policies = { total_count: 1, branch_policies: [{ type: 'branch', name: 'main' }] };
  checkPolicy(branch, environment, policies, 'abc');
  for (const change of [{protected:false}, {commit:{sha:'other'}}])
    assert.throws(() => checkPolicy({...branch,...change}, environment, policies, 'abc'));
  for (const change of [{can_admins_bypass:true}, {protection_rules:[]}, {deployment_branch_policy:null}])
    assert.throws(() => checkPolicy(branch, {...environment,...change}, policies, 'abc'));
  for (const change of [{total_count:2}, {branch_policies:[{type:'tag',name:'main'}]}])
    assert.throws(() => checkPolicy(branch, environment, {...policies,...change}, 'abc'));
});

test('settings are read with the run token, then anonymously, and never skipped', async () => {
  const run = async (token, ...statuses) => {
    const used = [], get = async (url, { headers }) => {
      assert.equal(url, 'https://api.github.com/repos/NehoraiHadad/yahad/branches/main');
      used.push(headers.authorization ?? 'anonymous');
      const status = statuses.shift();
      return { ok: status === 200, status, json: async () => 'settings' };
    };
    try { return [await reader(token, get, () => {})('branches/main'), ...used]; } catch (error) { return [error.message, ...used]; }
  };
  const refused = status => 'Could not read branches/main (' + status + ')';
  assert.deepEqual(await run('T', 200), ['settings', 'Bearer T']);
  assert.deepEqual(await run('T', 403, 200), ['settings', 'Bearer T', 'anonymous']);
  assert.deepEqual(await run('T', 403, 403), [refused(403), 'Bearer T', 'anonymous']);
  assert.deepEqual(await run('T', 500), [refused(500), 'Bearer T']);
  assert.deepEqual(await run(undefined, 403), [refused(403), 'anonymous']);
});

test('one isolated signer, no unpinned actions or PR access to production', () => {
  assert.equal(workflow.match(/secrets\./g)?.length, 1);
  assert.equal(workflow.match(/contents: write/g)?.length, 1);
  const signer = workflow.split('\n  sign:\n')[1].split('\n  publish:\n')[0];
  assert.match(signer, /permissions: \{\}/);
  assert.match(signer, /environment: production/);
  assert.match(signer, /secrets.YAHAD_RELEASE_PRIVATE_KEY/);
  assert.match(signer, /workflow_dispatch.*refs\/heads\/main.*inputs.publish/);
  assert.doesNotMatch(signer, /uses:|checkout@|GH_TOKEN/);
  for (const [, action] of workflow.matchAll(/uses: (\S+)/g)) assert.match(action, /@[a-f0-9]{40}$/);
});

test('actual inline signer with synthetic key, wrong key, wrong source, altered bytes and missing assets', t => {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-ci-'));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const {privateKey, publicKey} = generateKeyPairSync('ec', {namedCurve:'prime256v1'});
  const spki = publicKey.export({type:'spki',format:'der'});
  const version = '1.2.3';
  const commit = 'a'.repeat(40);
  const bytes = Buffer.from(JSON.stringify({product:'yahad-windows-release',format:2,keyId:hash(spki).slice(0,16),
    version,sourceCommit:commit}));
  const output = join(dir, 'output');
  const sign = workflow.split("<<'SIGN'\n")[1].split('\n          SIGN')[0];
  assert.ok(sign.includes(pin));
  const run = (extra = {}) => spawnSync(process.execPath, ['--input-type=module'], {input:sign.replace(pin,hash(spki)),
    encoding:'utf8',env:{ GITHUB_OUTPUT:output, GITHUB_SHA:commit, VERSION:version, MANIFEST:bytes.toString('base64'),
      PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'pem'}), ...extra }});
  for (const change of [{PRIVATE_KEY:''}, {PRIVATE_KEY:generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'})},
      {GITHUB_SHA:'different'}, {VERSION:'2.0.0'}, {MANIFEST:''}]) {
    const failed = run(change);
    assert.notEqual(failed.status,0);
    assert.doesNotMatch(failed.stdout + failed.stderr, /BEGIN PRIVATE KEY/);
  }
  const result = run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout + result.stderr,'');
  const signature = readFileSync(output,'utf8').trim().slice('signature='.length);
  assert.equal(verifyRelease(spki,bytes,Buffer.from(signature,'base64')).version, version);
  rmSync(output);
  const names = windowsNames(version);
  const hashes = {};
  for (const name of [names.setup,names.manifest,names.app,'Yahad.Setup.exe','yachad-app.zip','yachad-release.json','yachad-updater.json','yachad-updater.zip']) {
    const payload = name === names.manifest ? bytes : Buffer.from(name);
    hashes[name] = hash(payload);
    writeFileSync(join(dir,name),payload);
  }
  const env = {MANIFEST:bytes.toString('base64'),VERSION:version,LATEST:'v1.2.2',GITHUB_SHA:commit,SIGNATURE:signature,HASHES:JSON.stringify(hashes)};
  assert.throws(() => prepare(dir,{...env,MANIFEST:''},spki),/Different signing input/);
  assert.throws(() => prepare(dir,{...env,SIGNATURE:'bad'},spki));
  assert.throws(() => prepare(dir,{...env,LATEST:'v1.2.3'},spki));
  writeFileSync(join(dir,names.app),'changed');
  assert.throws(() => prepare(dir,env,spki),/Asset mismatch/);
  writeFileSync(join(dir,names.app),names.app);
  const expected = prepare(dir,env,spki);
  const assets = Object.entries(expected).map(([name,value])=>({name,state:'uploaded',digest:'sha256:'+value}));
  verifyAssets({assets},expected);
  assert.throws(() => verifyAssets({assets:assets.slice(1)},expected));
  assets[0].digest = 'bad';
  assert.throws(() => verifyAssets({assets},expected));
});
