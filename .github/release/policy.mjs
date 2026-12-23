import { pathToFileURL } from 'node:url';

export function checkPolicy(branch, environment, policies, commit) {
  if (!branch.protected || branch.commit.sha !== commit) throw Error('Require the current protected main commit');
  if (environment.can_admins_bypass !== false) throw Error('Disable administrator bypass on production');
  const reviewers = environment.protection_rules.find(rule => rule.type === 'required_reviewers')?.reviewers;
  if (reviewers?.length !== 1 || reviewers[0].type !== 'User' || reviewers[0].reviewer.id !== 106696390)
    throw Error('Require approval by NehoraiHadad on production');
  const policy = policies.branch_policies[0];
  if (!environment.deployment_branch_policy?.custom_branch_policies || policies.total_count !== 1 ||
      policy?.type !== 'branch' || policy.name !== 'main') throw Error('Restrict production to the main branch only');
}

/** Reads GitHub's public settings. Anonymous requests share 60 an hour with every other
 * runner on the same address and are then refused (403), so the run's own token is used
 * first. If the token may not read something, it is read anonymously. Neither way skips a
 * check: a setting that cannot be read stops the release. */
export function reader(token, get = fetch, log = console.log) {
  return async path => {
    let status;
    for (const auth of token ? [token, ''] : ['']) {
      const response = await get('https://api.github.com/repos/NehoraiHadad/yahad/' + path,
        { headers: auth ? { authorization: 'Bearer ' + auth } : {}, redirect: 'error', signal: AbortSignal.timeout(15000) });
      status = response.status;
      if (response.ok) { log('Read ' + path + (auth ? ' with the run token' : ' anonymously')); return response.json(); }
      if (![401, 403, 404].includes(status)) break;
    }
    throw Error('Could not read ' + path + ' (' + status + ')');
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = reader(process.env.GH_TOKEN);
  const branch = await read('branches/main');
  checkPolicy(branch, await read('environments/production'),
    await read('environments/production/deployment-branch-policies'), process.env.GITHUB_SHA ?? branch.commit.sha);
  console.log('Production policy checks passed');
}
