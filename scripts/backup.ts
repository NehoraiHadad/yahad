import { loadEnvFile } from 'node:process';
import { resolve } from 'node:path';
import { loadConfig } from '../src/config.js';
import { ask, closePrompt } from './prompt.js';
import { createBackup, restoreBackup } from './backup-lib.js';
try {
  loadEnvFile('.env');
} catch {}
const [action, arg, target] = process.argv.slice(2);
try {
  const pass = await ask('Backup passphrase, 18+ characters (not the app password): ', true);
  if (action === 'create') {
    if (!arg) throw new Error('Output directory required');
    const config = loadConfig();
    const path = await createBackup(
      config.dataDir,
      process.env.MASTER_KEY_FILE!,
      resolve(arg),
      pass,
    );
    console.log('Encrypted backup created:', path);
  } else if (action === 'restore' || action === 'restore-waha') {
    if (!arg || !target) throw new Error('Archive and new target required');
    await restoreBackup(resolve(arg), resolve(target), pass, action);
    console.log(
      action === 'restore-waha'
        ? 'WAHA copy ready. Child grants cleared. Use the restored key and directory, pair the same phone and review each grant.'
        : 'Authenticated restore complete. All browser sessions invalidated. Use the original connector, restored DATA_DIR and MASTER_KEY_FILE.',
    );
  } else throw new Error('Use create OUT_DIR or restore|restore-waha ARCHIVE NEW_DIR');
} catch {
  console.error(
    'Backup operation failed. Check passphrase, paths, permissions, and that the service is stopped. No backup contents logged.',
  );
  process.exitCode = 1;
} finally { closePrompt(); }
