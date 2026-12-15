#!/usr/bin/env python3
"""One-time operator command for a systemd installation. Run from a reviewed release."""
import fcntl
import grp
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import stat
import subprocess
import sys
import tempfile
import time

ENV = Path('/etc/yachad/yachad.env')
CURRENT = Path('/opt/yachad/current')
LOCK = Path('/var/lib/yachad-updates/worker.lock')
TOOLS = Path(__file__).resolve().parent
PATH = '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
SERVICE = 'yachad.service'
PASSWORD = Path('/etc/yachad/update-backup-passphrase')


def settings(text):
    values = {}
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        name, sep, raw = line.partition('=')
        parts = shlex.split(raw)
        if not sep or not re.fullmatch('[A-Z_]+', name) or name in values or len(parts) != 1:
            raise ValueError('Unsupported environment format')
        values[name] = parts[0]
    return values


def prepare(text):
    values = settings(text)
    if values.get('ALLOW_REAL_WHATSAPP') != 'I_APPROVE_UNOFFICIAL_LINK':
        raise ValueError('Real account consent required')
    if values.get('CONNECTOR') == 'waha' and values.get('WAHA_UPGRADE') == '1':
        if (values.get('WAHA_URL') != 'http://127.0.0.1:3100' or
                not re.fullmatch('[a-f0-9]{64}', values.get('WAHA_API_KEY', ''))):
            raise ValueError('Existing WAHA settings differ')
        return text, values
    if values.get('CONNECTOR') != 'baileys' or any(k.startswith('WAHA_') for k in values):
        raise ValueError('Expected an existing Baileys installation')
    updated = re.sub(r'^CONNECTOR=.*$', 'CONNECTOR=waha', text, flags=re.M)
    updated = updated.rstrip('\n') + '\nWAHA_UPGRADE=1\nWAHA_URL=http://127.0.0.1:3100\nWAHA_API_KEY=' + secrets.token_hex(32) + '\n'
    return updated, settings(updated)


def replace_environment(text, original):
    fd, tmp = tempfile.mkstemp(dir=ENV.parent)
    try:
        with os.fdopen(fd, 'w') as out:
            out.write(text)
            out.flush()
            os.fchown(fd, original.st_uid, original.st_gid)
            os.fchmod(fd, stat.S_IMODE(original.st_mode))
            os.fsync(fd)
        os.replace(tmp, ENV)
    finally:
        Path(tmp).unlink(missing_ok=True)


def ready(port, path, expected, key=None):
    for _ in range(60):
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=2)
        try:
            conn.request('GET', path, headers={'X-Api-Key': key} if key else {})
            response = conn.getresponse()
            if response.status == 200:
                body = json.loads(response.read(65536))
                if all(body.get(k) == v for k, v in expected.items()):
                    return
                raise ValueError('Unexpected service identity')
        except (OSError, http.client.HTTPException):
            pass
        finally:
            conn.close()
        time.sleep(1)
    raise TimeoutError('Service unavailable')


def systemctl(action):
    subprocess.run(['/usr/bin/systemctl', action, SERVICE], check=True, timeout=90)


def activate(old, new, info, values, config):
    if old == new:
        return
    systemctl('stop')
    try:
        # Only the unprivileged service user runs application code. Verify a complete restore.
        with PASSWORD.open('rb') as password:
            subprocess.run(['/usr/bin/python3', '/usr/local/lib/yachad-updater/data-lock.py',
                            values['DATA_DIR'], config['node'], '--import', 'tsx', 'scripts/update-backup.ts',
                            values['DATA_DIR'], values['MASTER_KEY_FILE'], '/var/backups/yachad-updates', '--verify'],
                           cwd=CURRENT, user='yachad', group='yachad', extra_groups=[], env={'PATH': PATH},
                           stdin=password, timeout=900, check=True)
        replace_environment(new, info)
        systemctl('start')
        ready(int(values['PORT']), '/health/ready', {'ok': True, 'version': config['version']})
    except BaseException:
        replace_environment(old, info)
        systemctl('restart')
        raise


def main():
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise ValueError('Requires an administrator')
    os.umask(0o077)
    with LOCK.open('r+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        info = ENV.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or
                not (stat.S_IMODE(info.st_mode) == 0o600 or
                     (stat.S_IMODE(info.st_mode) == 0o640 and info.st_gid == grp.getgrnam('yachad').gr_gid))):
            raise ValueError('Unexpected service configuration permissions')
        old = ENV.read_text()
        new, values = prepare(old)
        config = json.loads(Path('/etc/yachad/updates.json').read_bytes())
        if (values['DATA_DIR'] != config['dataDirectory'] or values['MASTER_KEY_FILE'] != config['masterKeyFile'] or
                config['backupDirectory'] != '/var/backups/yachad-updates' or
                config['backupPassphraseFile'] != '/etc/yachad/update-backup-passphrase'):
            raise ValueError('Unsupported update layout')
        version = json.loads((CURRENT / 'package.json').read_bytes())['version']
        if tuple(map(int, version.split('.'))) < (0, 7, 0):
            raise ValueError('Install Yahad 0.7.0 or later first')
        ready(int(values['PORT']), '/health/ready', {'ok': True, 'version': version})
        print('Starting the pinned GOWS image. The family service is still running.', flush=True)
        subprocess.run(['/bin/bash', str(TOOLS / 'waha-compose.sh'), '--env-file', '/dev/null', 'up', '-d'],
                       cwd='/', env={'PATH': PATH, 'HOME': '/root', 'WAHA_API_KEY': values['WAHA_API_KEY']},
                       check=True, timeout=1800)
        ready(3100, '/api/server/version', {'engine': 'GOWS', 'version': '2026.11.1'}, values['WAHA_API_KEY'])
        activate(old, new, info, values, dict(config, version=version))
    print('Ready. Complete the switch in the parent screen. No account was disconnected.')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        sys.exit('WAHA setup stopped (' + type(exc).__name__ + '). Check Docker Compose, the installed version and service status.')
