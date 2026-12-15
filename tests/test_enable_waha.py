import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('enable_waha', Path(__file__).resolve().parents[1] / 'deploy/enable-waha.py')
waha = importlib.util.module_from_spec(spec)
spec.loader.exec_module(waha)

OLD = '''CONNECTOR=baileys
ALLOW_REAL_WHATSAPP=I_APPROVE_UNOFFICIAL_LINK
DATA_DIR=/var/lib/yachad/store
MASTER_KEY_FILE=/etc/yachad/master.key
PORT=3000
# retain this comment
'''


class Preparation(unittest.TestCase):
    def test_preserve_configuration_and_reuse_local_key(self):
        new, values = waha.prepare(OLD)
        self.assertEqual(new, waha.prepare(new)[0])
        self.assertIn('# retain this comment', new)
        self.assertEqual(values['CONNECTOR'], 'waha')
        self.assertEqual(values['WAHA_UPGRADE'], '1')
        self.assertEqual(len(values['WAHA_API_KEY']), 64)
        self.assertNotEqual(values['WAHA_API_KEY'], waha.prepare(OLD)[1]['WAHA_API_KEY'])

    def test_refuse_unrelated_or_unapproved_installations(self):
        for text in (OLD.replace('baileys', 'mock'), OLD.replace('I_APPROVE_UNOFFICIAL_LINK', 'no'),
                     OLD + 'WAHA_API_KEY=other\n', OLD + 'CONNECTOR=baileys\n'):
            with self.assertRaises(ValueError):
                waha.prepare(text)

    def test_verified_backup_precedes_switch_and_failed_health_restores_config(self):
        with TemporaryDirectory() as root:
            env = Path(root) / 'app.env'
            password = Path(root) / 'password'
            password.write_text('synthetic test only')
            env.write_text(OLD)
            env.chmod(0o600)
            new, values = waha.prepare(OLD)
            actions = []
            def backup(command, **options):
                self.assertEqual(options['user'], 'yachad')
                self.assertEqual(command[-1], '--verify')
                self.assertEqual(env.read_text(), OLD)
                actions.append('backup')
            def unhealthy(*args):
                self.assertEqual(env.read_text(), new)
                raise TimeoutError()
            with patch.object(waha, 'ENV', env), patch.object(waha, 'PASSWORD', password), \
                    patch.object(waha, 'systemctl', actions.append), patch.object(waha, 'ready', unhealthy), \
                    patch.object(waha.subprocess, 'run', backup):
                with self.assertRaises(TimeoutError):
                    waha.activate(OLD, new, env.stat(), values, {'node':'node', 'version':'0.7.0'})
            self.assertEqual(actions, ['stop', 'backup', 'start', 'restart'])
            self.assertEqual(env.read_text(), OLD)
            self.assertEqual(env.stat().st_mode & 0o777, 0o600)
