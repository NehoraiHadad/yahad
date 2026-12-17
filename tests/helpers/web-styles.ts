import { readFileSync } from 'node:fs';

/** web/styles/*.css joined in the order web/main.tsx loads them, i.e. the app's own cascade. */
export function appStyles(): string {
  const main = readFileSync(new URL('../../web/main.tsx', import.meta.url), 'utf8');
  const files = [...main.matchAll(/^import '\.\/(styles\/[\w-]+\.css)';$/gm)].map(([, file]) => file);
  if (!files.length) throw new Error('web/main.tsx must import web/styles');
  return files.map(file => readFileSync(new URL('../../web/' + file, import.meta.url), 'utf8')).join('\n');
}
