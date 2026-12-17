import json
import os
from pathlib import Path
import stat
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from deploy import updater

APPROVED = 'CONNECTOR=baileys\nALLOW_REAL_WHATSAPP=I_APPROVE_UNOFFICIAL_LINK\n'


class ManagedWaha(unittest.TestCase):
    def test_pins_match_deployment(self):
        deploy = Path(updater.__file__).parent
        for arch, filename in [('aarch64', 'waha.arm64.yaml'), ('x86_64', 'waha.compose.yaml')]:
            image = updater.WAHA_IMAGES[arch]
            self.assertIn('image: ' + image, (deploy / filename).read_text())
            self.assertRegex(image, r'@sha256:[0-9a-f]{64}$')
            service = updater.waha_spec(image)['services']['waha']
            self.assertEqual(service['ports'], ['127.0.0.1:3100:3000'])
            self.assertEqual(service['environment']['WHATSAPP_DEFAULT_ENGINE'], 'GOWS')
            self.assertEqual(service['volumes'], ['sessions:/app/.sessions'])
            self.assertEqual(service['logging']['driver'], 'none')
            self.assertEqual(service['environment']['WAHA_PRESENCE_AUTO_ONLINE'], 'false')
        # Both definitions must stay equal: one is for manual installs, one for managed ones.
        manual = (deploy / 'waha.compose.yaml').read_text()
        for name in service['environment']:
            self.assertIn(f'      {name}: ', manual)

    def test_optional_dependency_and_key_persistence(self):
        with TemporaryDirectory() as directory:
            state = Path(directory)
            config = dict(appUser='yachad', stateDirectory=directory)
            record = state / 'waha.json'
            group = 123
            # Model root ownership on unprivileged CI runners.
            real_lstat = Path.lstat

            def owned(path):
                data = list(real_lstat(path))
                data[4:6] = [0, group]
                return os.stat_result(data)

            env = state / 'app.env'
            env.write_text(APPROVED)
            env.chmod(0o600)
            with patch.object(updater, 'WAHA_STATE', state), patch.object(updater, 'WAHA_ENV', env), \
                    patch.object(Path, 'lstat', owned), patch.object(os, 'chown'), \
                    patch.object(subprocess, 'run') as run, patch.object(updater, 'waha_ready', return_value=True):
                for content in ['CONNECTOR=mock', APPROVED + 'WAHA_URL=http://other', APPROVED.replace('I_APPROVE_UNOFFICIAL_LINK', 'no')]:
                    env.write_text(content)
                    updater.prepare_waha(config, group)
                run.assert_not_called()
                self.assertFalse(record.exists())
                env.write_text(APPROVED)
                run.side_effect = FileNotFoundError()
                updater.prepare_waha(config, group)
                initial = json.loads(record.read_bytes())
                self.assertFalse(initial['ready'])
                self.assertEqual(stat.S_IMODE(record.stat().st_mode), 0o640)
                run.side_effect = None
                self.assertTrue(updater.prepare_waha(config, group))
                saved = json.loads(record.read_bytes())
                self.assertEqual(saved, dict(key=initial['key'], ready=True))
                args, kwargs = run.call_args
                self.assertEqual(kwargs['env']['WAHA_API_KEY'], saved['key'])
                self.assertNotIn(saved['key'], repr(args) + repr(kwargs['input']))
                self.assertEqual(kwargs['env']['DOCKER_HOST'], 'unix:///var/run/docker.sock')
                run.side_effect = subprocess.TimeoutExpired('docker', 240)
                updater.prepare_waha(config, group)
                self.assertEqual(saved, json.loads(record.read_bytes()))
                self.assertEqual(env.read_text(), APPROVED)
