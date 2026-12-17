# Explicit GitHub-HTTPS updater self-updates

This is an **owner-enrolled profile**, not a signature-verification bypass.
It allows project releases to update the privileged worker, then the application
and supported database schema, without creating signing keys. A new
`deploy/install.py` run enrolls itself, after printing this trust, with no
separate step; see [enrollment on a new install](#enrollment-on-a-new-install).
Publication does not activate it on a machine installed before that: such a
machine still needs the reviewed one-time local bootstrap. No host deployment, provider interaction or real-data migration is
implied by local synthetic tests.

## Trust and immutable boundary

The owner delegates future updater-code authority to stable GitHub Releases in
**NehoraiHadad/yahad**, through certificate-verified HTTPS. The fixed repository,
allowed GitHub asset API/redirect hosts and bounded archive rules remain enforced.
There is no configurable URL, shell hook or destination path in a release/web
request. SHA-256, manifest digests and byte counts bind exact bytes; **they do not
independently authenticate the publisher**. A compromised GitHub publishing
account/repository can publish malicious privileged worker code under this trust
choice. The owner accepts that boundary explicitly rather than being asked to
manage a signing key.

The runtime archive contains only `updater.py`. The launcher, supervisor,
transport, helper ABI, source policy and systemd permissions are installed once
and cannot be changed through this release path. OS/Node/Caddy changes,
permission/source changes or an incompatible immutable ABI require a separately
reviewed bootstrap. This supports compatible project upgrades end-to-end, not
all conceivable future host changes.

Signature-pinned installations remain signed. A missing/failed signature never
falls back to this profile. The HTTPS bootstrap refuses signature pins, signed
source policies, unknown direct workers and conflicting partial enrollment; it
never deletes keys or rewrites app trust.

## Enrollment on a new install

`deploy/install.py` reuses the reviewed `Bootstrap` class, after the first parent
exists and before any scheduler has started, so no worker runs outside the
supervisor. It builds the initial pair from its own `deploy/updater.py`. The
confirmation is its one yes/no, after the printed trust notice; there is no opt-out.
Existing installations are never enrolled by rerunning it. A rerun on an enrolled
machine treats the launcher, supervisor and their drop-ins as the managed files
and changes nothing; an interrupted enrollment resumes on rerun.

`INITIAL_WORKER_SHA256` in `deploy/upgrade-worker-github.py` pins `deploy/updater.py`,
and the installer refuses to run otherwise. So **changing `deploy/updater.py` also
requires updating that pin**; `tests/test_github_bootstrap.py` fails until they agree.

## One-time bootstrap on an existing installation

Only for machines installed before enrollment joined the installer.

Supported starting workers are the exact historical legacy worker and the exact
reviewed protocol-2 direct worker installed by the 0.5.0 manual transition, or
the exact protocol-3 direct worker of a guided install from before that change. The
bootstrap verifies existing helper bytes, safe ownership/paths, concrete operator,
stable matching app journal, lock and loaded/quiet systemd units. Unknown layouts
or pending recovery are a stop, not permission to rerun fresh setup.

Prepare a local standalone artifact from the final reviewed checkout:

```sh
python3 scripts/package-github-upgrade.py /PRIVATE_NEW_OUTPUT
```

It contains the new bootstrap, its hash-pinned reusable manual helper module,
immutable supervisor/transport, the separate target-bound request helper with its
reviewed reusable module, and exact initial runtime JSON/ZIP. There are no
signatures, keys, credentials or family data. The outer archive hash must be
compared with the reviewed handoff. A checksum served beside an unchecked archive
is not an independent publisher identity check. This command is packaging only;
it does not publish an asset or provide a download URL.

After verifying and extracting the delivered artifact, use an ordinary owner
account and a local interactive terminal:

```sh
sudo python3 -I -B upgrade-worker-github.py --check-only
sudo python3 -I -B upgrade-worker-github.py
sudo python3 -I -B request-update-github.py
```

The mutation path requires the exact confirmation **`ENABLE GITHUB UPDATER`**.
This explicitly authorizes future privileged updater downloads from the fixed
owner repository. The source profile becomes enabled while existing app
`enabled`, auto/notify mode, operator, version pin, data/key paths and status bytes
remain unchanged. No new key, token or backup secret is created. Check-only and
blank/incorrect confirmation create no files and change no services.

The existing worker lock is held across confirmation/provisioning. Only active
updater timer/path schedulers are temporarily paused and restored; inactive ones
stay inactive. Existing app code/data are not replaced by bootstrap. It verifies
the initial worker through read-only capability probes, installs explicit
read-only unit boundaries, and atomically replaces the launcher **last**. The
capability probe reads the current schema to establish compatibility; it does not
migrate the database or contact a provider. Restored schedulers may immediately
execute an already authorized automatic update/request.

Save the printed prior scheduler states. SIGKILL, power loss, uncertain replacement
or a probe changing protected state can leave schedulers paused. Inspect the
read-only check and local state before restoring only previously active schedulers;
never blindly restore old worker code, clear journals or downgrade a migrated DB.
An exact completed enrollment is a no-op even after its runtime has advanced;
rerunning bootstrap does not reset policy, version history or the active runtime.

## Initial app install from the existing 0.5.0 UI

The third command is a **separate** local app-install flow, not an automatic step
inside bootstrap. It bridges the old UI, which cannot send the new target-bound
install contract. It first queues and correlates a fresh check. Under an existing
`auto` policy that check may already install; the helper warns about this and
verifies the resulting exact version/schema readiness without queuing a duplicate.
No mode is silently changed.

Otherwise it displays the root-reported version and release fingerprint and asks
for exactly `INSTALL <version>`. It rechecks the target, configuration/operator
and HTTPS enrollment under the existing worker lock, then queues an install bound
to that same `{version,fingerprint}`. A different latest release yields
`target_changed`, not silent substitution. Both worker and transport revalidate
that identity before updater/app mutation. It preserves an existing queue, prints
a correlation UUID before publication and waits for that UUID's terminal result,
matching target, exact installed version and recorded schema readiness. It never
opens the family DB, restores data or guesses that waking systemd means success.

If interrupted, use the printed UUID without queueing again:

```sh
sudo python3 -I -B request-update-github.py --status PRINTED_REQUEST_UUID
```

This status command is read-only and does not require a new owner/TTY confirmation.
Timeout means pending/unconfirmed, not canceled. A recovery-required or failed
request is a stop for inspection; the helper does not clear recovery, reset policy
or retry a different target automatically.

## Release publication and update order

`npm run release:publish` puts a no-key worker bundle in every release, packaged by:

```sh
node scripts/release-updater.mjs package-github RUNTIME_VERSION /PRIVATE_NEW_RUNTIME_OUTPUT
```

It produces `yachad-updater.json` and `yachad-updater.zip`, not an empty/fake
signature. Signed publication retains the separate `package VERSION OUT KEY`
command. Packaging itself never publishes or activates anything.

The runtime version is separate from the app version and is derived from it:
`major+1.minor.patch`, so app 0.6.1 carries runtime 1.6.1. It says nothing about what
changed. An enrolled machine refuses a runtime at or below the one it already accepted
unless the manifest bytes are identical, reports that as `incompatible`, and so also
stops its app update. The archive bytes differ between zlib builds, so republishing an
old runtime version cannot be relied on to match. Deriving it puts each release above
all earlier ones and above the bootstrap's initial 1.0.1 (the publish refuses otherwise),
so an unchanged `deploy/updater.py` simply reactivates under a new version. The supervisor
keeps every activated runtime directory, about 80 KB per release.

Carrying the pair every time also keeps idle checks small: the metadata-only path below
needs a runtime manifest to compare, and without one a healthy machine downloads the
app archive on each check.

Machines that are not enrolled ignore the pair. Direct workers, including the 0.5.0
worker, only look up the assets they require and refuse none; the Windows Updater selects
its own by exact name. A signature-pinned enrollment finds no `.sig` for this pair, so its
runtime check reports `invalid_release` and its app update continues as before.

Discovery uses GitHub’s `/releases/latest` selection, not a scan for the highest
semantic version. Versions still must advance. The target fingerprint binds all
named asset objects in that selected release, not merely its displayed version.
Changing/replacing release assets invalidates an already displayed target; perform
a fresh check and confirmation rather than reusing stale intent.

The normal sequence uses one fixed release/asset selection. Before committing
privileged updater code, transport checks the selected app's bounded JSON and ZIP,
including their exact manifest hash and archive integrity. The selection also
binds the updater runtime hash. Only then does it verify/probe/commit the compatible
updater. The worker performs a second bounded download, verifies the same selected
manifest/archive identity, and builds/smoke-tests the app before downtime. A later
fetch/build failure may therefore leave the newly committed updater installed;
it does not imply that the app or database was upgraded, and that worker is not
automatically downgraded.

The worker stops the app, writes and syncs an encrypted pre-update backup,
activates the app, allows its transactional migration as the app user, and checks
exact version, declared schema and actual SQLite schema. In notify mode, checks
only discover; installation needs an explicit valid
target-bound install request. In auto mode, checks follow the existing
owner-authorized automatic installation policy. Recovery/boot paths are offline.

An updater can advance its implementation/protocol within the fixed ABI. A DB
migration must explicitly support the actual previous schema and have a passing
synthetic fixture. Skipped unsupported schemas, incompatible ABI, unavailable
runtime/dependencies and storage failure cannot be made safe merely by labeling
a release compatible.

## Failure and verification contract

Pre-commit runtime failures retain/recover the previous verified worker. A worker
that has committed is **not** rolled back because subsequent app/DB work failed.
App recovery binds the runtime digest and previous/target schema. Old app code
may run only when the actual database still matches its prior schema. If a
migration committed and readiness then fails, `recovery_required` stops the app:
no automatic DB downgrade or restoration of stale messages/WhatsApp credentials.
Recovery may adopt an interrupted activation only when the persisted target
path/version/manifest digest, actual database schema and exact readiness all
match the journaled pair. Boot recovery does not prematurely claim that an app
is ready before it has started and passed that health check. It cannot mark an
unrelated request successful. A separately reviewed forward repair is preferable
to restoring old data.

Tests must cover source substitution, signature-profile non-regression, archive
and manifest tampering, replay/same-version replacement, inherited locking,
bootstrap cancellation/idempotence/conflicting enrollment, scheduler failures,
crash/durability boundaries, the joined worker→app→SQLite transition, release
selection races, exact readiness and pre/post-migration failures. Linux fixture
results do not establish ARM/systemd/live-provider or power-cut acceptance.
Those require separately authorized disposable-host acceptance before relying on
fully automatic operation on the actual installation.

## Scheduled release checks

Starting with 0.7.2, new Linux installs and HTTPS enrollments check GitHub
once per hour (`checkHours: 1`). The five-minute systemd timer still handles
local work, including a pending WAHA setup. Parent requests can check immediately.
Existing hosts keep both configured schedules and their immutable transport.
Only new transports can distinguish DNS, TLS, timeout and rate-limit failures
during root preflight. Application download failures now retry at the next
scheduled check without marking a version as permanently failed.

The root transport and direct application worker have separate caches. Configure
both `/etc/yachad/updates.json` and (when enrolled)
`/etc/yachad/updater-source.json` consistently. Existing six-hour integer values
remain supported. Root policy accepts only finite numeric intervals from five
minutes through seven days; booleans, strings, zero and shorter intervals fail
closed. Normal transport failures retain the interval backoff. Worker locks,
failed-version suppression, explicit-request semantics and auto/notify policy
are unchanged. A manual request can bypass a scheduled cache as before.

When the exact app target is already healthy/idle and the enrolled runtime
manifest is byte-identical, automatic HTTPS checks fetch release metadata and
the small runtime manifest only. They do not download ZIPs or authorize app work.
Changed app targets/runtime manifests still undergo complete existing preflight.
The root transport's `checkedAt` advances; the application status's `checkedAt`
is not rewritten by this metadata-only path. No new app check/install is claimed.

### Existing Raspberry Pi

For the protocol-2 direct worker installed by the 0.5.0 one-time replacement,
this interval already works without replacing code. Inspect the existing files:

```sh
sudo sha256sum /usr/local/lib/yachad-updater/updater.py
systemctl cat yachad-update.timer
sudoedit /etc/yachad/updates.json
```

For that exact direct worker the SHA-256 is
`22cd73dc810d08d90e1ec6af4e4b482bc60a0f42b44e1bf874c78682375264cd`.
For hourly checks, set only `"checkHours": 1` and
keep mode, enablement, operator, trust, paths and all other settings unchanged.
No service restart, timer replacement or application restart is required: the
next existing timer invocation reads the configuration. Check the timer with
`systemctl list-timers yachad-update.timer --all`. In auto mode this can install
an already published newer release at the next check; in notify mode it only
notifies. This does not enable updater self-updates.

Do not apply fractional intervals to an older HTTPS enrollment: its immutable
supervisor/transport/request helper reject them. Those components require a
separately reviewed local transition; an app ZIP or runtime update cannot replace
that privileged boundary. The new bootstrap is for eligible direct-worker
transitions and is not a general migration of already enrolled older launchers.
Do not rerun a bootstrap or overwrite immutable files to bypass that check.

The five-minute bootstrap is a new `yachad-github-updater-bootstrap-1.0.1.zip`
artifact with runtime 1.0.1; never replace the already published 1.0.0 archive.
The runtime now records a worker-liveness heartbeat on scheduled deferred/no-op
transport results, preserving app `checkedAt` and its existing outcome. This
keeps parent controls usable after 24 hours without claiming a new app preflight.

## Windows installations

Windows does not use the HTTPS-trust profile above. It has its own signed channel,
checked by `Yahad.Updater` (a service of the native installer).

- **Release.** One release carries both platforms, because the Raspberry Pi updater and the
  Windows Updater both read GitHub's single `/releases/latest`: a release without the Pi's
  assets stalls the Pi, and one without Windows assets hides the update from Windows. A GitHub-HTTPS
  Pi needs `yachad-release.json` and `yachad-app.zip` (`deploy/updater-transport.py` `APP_ASSETS`,
  `deploy/updater.py` `release_assets`); an enrolled Pi also takes its worker from the `yachad-updater.*`
  pair, which every release carries (see "Release publication and update order"). Windows needs
  `yahad-windows-release-<version>.json`, `yahad-windows-release-<version>.json.sig`,
  `yahad-windows-app-<version>.zip` and `Yahad.Setup-<version>.exe`, plus the same Setup as
  `Yahad.Setup.exe` for the landing page's fixed link: nine assets in all.
  The maintainer runs `npm run release:publish` (runbook:
  [installer/README.md](../installer/README.md#release-signing)), which builds and signs both sets locally
  and, after a typed confirmation, pushes `main` and the tag and creates the release. The
  private key stays on the maintainer's PC: no GitHub secret, no Authenticode certificate.
- **Discovery.** The Updater reads only GitHub's `/releases/latest` for the fixed
  repository (`NehoraiHadad/yahad`); drafts, prereleases and non-newer versions are ignored.
- **Verification.** The ECDSA P-256 signature is checked over the prefix
  `yahad-release-v2\n` plus the **raw manifest bytes** with the installed key before the
  manifest is parsed. Then the strict format-2 parse, the key id, the version order and
  the minimum-from-version and database-schema rules. A newer release without
  `yahad-windows-release-<version>.json` is not an update for Windows.
- **Track.** A newer infrastructure version takes the Setup track: the Updater
  downloads `Yahad.Setup-<version>.exe`, which carries the app too. The same
  infrastructure with a newer app takes the app track: it downloads only
  `yahad-windows-app-<version>.zip`. An app that needs a contract its release's own
  infrastructure does not offer is refused (`APP_NEEDS_INFRASTRUCTURE`). The selected
  file is downloaded only up to its signed size and accepted only if its SHA-256 matches.
- **Upgrade.** The Setup track runs the staged Setup with `--quiet-upgrade`; the app
  track runs the installed engine with `--apply-app`, which leaves the services,
  firewall rules and Caddy configuration as they are. Neither prompts. The database is
  migrated as the app starts; the application health check decides whether the release stays.
- **Rollback.** If the new version does not become healthy, the previous version and
  its pre-upgrade data are restored automatically.
- **Fail closed.** The trusted key is the one installed at
  `%ProgramFiles%\Yahad.FirstInstall\release-key.spki`, and the running Setup must carry
  the same one. A build without a key installs but refuses every upgrade; a missing,
  foreign, unsigned or tampered signature is refused and nothing falls back to HTTPS trust.
  Losing the private key means installed machines can only be reinstalled, not upgraded.
