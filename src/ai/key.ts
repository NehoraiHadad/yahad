import type { ApiId } from './types.js';

/** Which company a pasted key belongs to, where its shape says so. A plain "sk-" is used
 * by several companies, so it is not guessed. 'subscription' is a Claude sign-in token:
 * Anthropic does not let other apps hold one. */
export function recognizeKey(key: string): ApiId | 'subscription' | null {
  if (key.startsWith('sk-ant-oat') || key.startsWith('sk-ant-ort')) return 'subscription';
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (/^sk-(proj|svcacct|admin)-/.test(key)) return 'openai';
  if (/^AIza[\w-]{30,}$/.test(key)) return 'google';
  return null;
}
