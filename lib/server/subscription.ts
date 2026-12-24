import { tmpdir } from 'node:os';
import {
  query,
  type EffortLevel,
  type SDKResultMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';

/**
 * Runs detection through the local Claude Code login, so usage counts against that
 * person's own plan limits. For personal use on the machine that is logged in:
 * serving anyone else needs an API key.
 */

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOOPBACK_ADDRESS = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/;

/**
 * Rejects other devices, DNS rebinding (Host) and other websites (Origin).
 * Headers can be forged by a non-browser client, so this backs up binding the
 * server to loopback (`npm run dev:subscription`); it does not replace it.
 */
export function isLocalRequest(request: Request): boolean {
  const host = request.headers.get('host');
  if (!host || !LOOPBACK_HOSTS.has(hostnameOf(`http://${host}`) ?? '')) return false;

  const origin = request.headers.get('origin');
  if (origin && origin !== `http://${host}`) return false;

  // Next fills this in from the socket address when no proxy has set it.
  const forwarded = request.headers.get('x-forwarded-for');
  return !forwarded || forwarded.split(',').every((ip) => LOOPBACK_ADDRESS.test(ip.trim()));
}

function hostnameOf(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

/**
 * The environment for the Claude Code process, without anything that would take
 * priority over the subscription login and bill an API account instead.
 */
function subscriptionEnv(): Record<string, string | undefined> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDECODE$)/.test(name),
    ),
  );
  return { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
}

export interface SubscriptionRequest {
  model: string;
  effort: EffortLevel;
  system: string;
  schema: Record<string, unknown>;
  content: Exclude<SDKUserMessage['message']['content'], string>;
  signal: AbortSignal;
}

export async function runWithSubscription<T>({
  model,
  effort,
  system,
  schema,
  content,
  signal,
}: SubscriptionRequest): Promise<{ output: T; usage: SDKResultMessage['usage'] }> {
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort, { once: true });

  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null };
  }

  try {
    const messages = query({
      prompt: prompt(),
      options: {
        abortController,
        model,
        effort,
        systemPrompt: system,
        outputFormat: { type: 'json_schema', schema },
        env: subscriptionEnv(),
        // A plain model call: no tools, and none of the user's own setup.
        tools: [],
        skills: [],
        settingSources: [],
        strictMcpConfig: true,
        permissionMode: 'dontAsk',
        persistSession: false,
        cwd: tmpdir(),
      },
    });

    for await (const message of messages) {
      if (message.type === 'system' && message.subtype === 'init') {
        if (message.apiKeySource !== 'none' && message.apiKeySource !== 'oauth') {
          throw new Error(
            `Claude Code is using an API key (${message.apiKeySource}), not a subscription. Run \`claude auth login\`.`,
          );
        }
      }
      if (message.type !== 'result') continue;

      if (message.subtype !== 'success') {
        throw new Error(message.errors.join('; ') || `Claude Code failed: ${message.subtype}`);
      }
      if (message.is_error) throw new Error(message.result || 'Claude Code failed');
      if (message.structured_output === undefined) {
        throw new Error('Claude Code returned no structured result for this page.');
      }
      return { output: message.structured_output as T, usage: message.usage };
    }
    throw new Error('Claude Code ended without a result.');
  } finally {
    signal.removeEventListener('abort', abort);
    abort();
  }
}
