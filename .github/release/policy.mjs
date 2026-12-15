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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Public read-only endpoints. The GITHUB_TOKEN cannot request environment administration access.
  const read = async path => {
    const response = await fetch('https://api.github.com/repos/NehoraiHadad/yahad/' + path,
      { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('Could not read ' + path + ' (' + response.status + ')');
    return response.json();
  };
  const branch = await read('branches/main');
  checkPolicy(branch, await read('environments/production'),
    await read('environments/production/deployment-branch-policies'), process.env.GITHUB_SHA ?? branch.commit.sha);
  console.log('Production policy checks passed');
}
