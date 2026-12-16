import { lstatSync, readFileSync } from 'node:fs';
import { platformFiles, type PlatformFiles } from './platform-files.js';
import { resolve } from 'node:path';
import { z } from 'zod';
import { parseAdditionalOrigins } from './allowed-origins.js';
import { parseHomeNetwork, type HomeNetwork } from './home-network.js';
// Only the updater can publish this record. Its directory is root-owned
// and read-only to the service. Never return the record to a browser.
function managedWaha() {
  const path = '/var/lib/yachad-updates/waha.json';
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.uid !== 0 || (st.mode & 0o777) !== 0o640 || st.size > 1024) return;
    const record = z.object({ ready: z.boolean(), key: z.string().regex(/^[a-f0-9]{64}$/) })
      .strict().parse(JSON.parse(readFileSync(path, 'utf8')));
    if (record.ready) return { url: 'http://127.0.0.1:3100', apiKey: record.key };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Invalid managed WAHA configuration');
  }
}

export function refreshManagedWaha(config: Config) {
  if (!config.managedWaha || config.waha || config.connector !== 'baileys') return;
  config.waha = managedWaha();
  config.wahaUpgrade = !!config.waha;
}

export interface Config {
  dataDir: string;
  masterKey: Buffer;
  connector: 'mock' | 'baileys' | 'waha';
  wahaUpgrade?: boolean;
  managedWaha?: boolean;
  waha?: { url: string; apiKey: string; callback?: string; hookKey?: string };
  realAllowed: boolean;
  host: string;
  port: number;
  origin: string;
  additionalOrigins?: string[];
  homeNetwork?: HomeNetwork;
  secureCookie: boolean;
  maxMedia: number;
  maxStorage: number;
  childIdleMs: number;
  sessionMs: number;
  updateStatusFile?: string;
  diagnosticsEnabled?: boolean;
  diagnosticsRetentionDays?: number;
  diagnosticsFlushSeconds?: number;
  tls?: { cert: Buffer; key: Buffer };
}
export function loadConfig(files: PlatformFiles = platformFiles): Config {
  const env = z
    .object({
      DATA_DIR: z.string().default('./data'),
      MASTER_KEY_FILE: z.string(),
      CONNECTOR: z.enum(['mock', 'baileys', 'waha']).default('mock'),
      ALLOW_REAL_WHATSAPP: z.string().default('no'),
      HOST: z.string().default('127.0.0.1'),
      PORT: z.coerce.number().int().min(1).max(65535).default(3000),
      APP_ORIGIN: z.url(),
      APP_ADDITIONAL_ORIGINS: z.string().max(4096).default(''),
      APP_JOIN_PAGE: z.string().max(512).optional(),
      APP_HOME_ADDRESS: z.string().max(64).optional(),
      APP_HOME_CERTIFICATE_SHA256: z.string().max(128).optional(),
      COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
      MAX_MEDIA_MB: z.coerce.number().min(1).max(32).default(16),
      MAX_STORAGE_MB: z.coerce.number().min(64).default(2048),
      CHILD_IDLE_MINUTES: z.coerce.number().min(1).max(120).default(15),
      SESSION_HOURS: z.coerce.number().min(1).max(48).default(12),
      DIAGNOSTICS_ENABLED: z.enum(['true', 'false']).default('true'),
      DIAGNOSTICS_RETENTION_DAYS: z.coerce.number().int().min(1).max(7).default(7),
      DIAGNOSTICS_FLUSH_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
    })
    .parse(process.env);
  const path = resolve(env.MASTER_KEY_FILE);
  const masterKey = Buffer.from(files.readMasterKey(path).toString('utf8').trim(), 'base64');
  if (masterKey.length !== 32) throw new Error('Master key must be 32 random bytes in base64');
  if (env.CONNECTOR !== 'mock' && env.ALLOW_REAL_WHATSAPP !== 'I_APPROVE_UNOFFICIAL_LINK')
    throw new Error('Real WhatsApp needs explicit local approval');
  const origin = new URL(env.APP_ORIGIN).origin;
  if (
    env.COOKIE_SECURE === 'false' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)
  )
    throw new Error('Insecure cookies allowed only on localhost');
  const managed = process.platform === 'linux' && env.CONNECTOR === 'baileys' &&
    process.env.UPDATE_STATUS_FILE === '/var/lib/yachad-updates/status.json' &&
    !Object.keys(process.env).some(key => key.startsWith('WAHA_'));
  const candidate = managed ? managedWaha() : undefined;
  return {
    managedWaha: managed,
    dataDir: resolve(env.DATA_DIR),
    masterKey,
    connector: candidate ? 'waha' : env.CONNECTOR,
    wahaUpgrade: !!candidate || (env.CONNECTOR === 'waha' && process.env.WAHA_UPGRADE === '1'),
    waha: env.CONNECTOR === 'waha' ? {
      url: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/).parse(process.env.WAHA_URL ?? 'http://127.0.0.1:3100'),
      apiKey: z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/).parse(process.env.WAHA_API_KEY),
      ...(process.env.WAHA_CALLBACK_URL ? {
        callback: z.string().regex(/^http:\/\/(?:127\.0\.0\.1|host\.docker\.internal):\d{1,5}\/hooks\/waha$/).parse(process.env.WAHA_CALLBACK_URL),
        hookKey: z.string().regex(/^[a-zA-Z0-9_-]{32,128}$/).parse(process.env.WAHA_HOOK_KEY),
      } : {}),
    } : candidate,
    realAllowed: env.ALLOW_REAL_WHATSAPP === 'I_APPROVE_UNOFFICIAL_LINK',
    host: env.HOST,
    port: env.PORT,
    origin,
    additionalOrigins: parseAdditionalOrigins(env.APP_ADDITIONAL_ORIGINS, env.COOKIE_SECURE === 'true'),
    homeNetwork: parseHomeNetwork(env.APP_JOIN_PAGE, env.APP_HOME_CERTIFICATE_SHA256, origin, env.APP_HOME_ADDRESS),
    secureCookie: env.COOKIE_SECURE === 'true',
    maxMedia: env.MAX_MEDIA_MB * 1024 ** 2,
    maxStorage: env.MAX_STORAGE_MB * 1024 ** 2,
    childIdleMs: env.CHILD_IDLE_MINUTES * 60_000,
    sessionMs: env.SESSION_HOURS * 3600_000,
    updateStatusFile: process.env.UPDATE_STATUS_FILE,
    diagnosticsEnabled: env.DIAGNOSTICS_ENABLED === 'true',
    diagnosticsRetentionDays: env.DIAGNOSTICS_RETENTION_DAYS,
    diagnosticsFlushSeconds: env.DIAGNOSTICS_FLUSH_SECONDS,
    ...(process.env.TLS_CERT_FILE && process.env.TLS_KEY_FILE
      ? {
          tls: {
            cert: readFileSync(process.env.TLS_CERT_FILE),
            key: readFileSync(process.env.TLS_KEY_FILE),
          },
        }
      : {}),
  };
}
