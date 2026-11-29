// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ create: vi.fn(() => [{ name: 'sessions_history' }, { name: 'write' }]) }));
vi.mock('../../openclaw_runtime/src/agents/openclaw-tools', () => ({ createOpenClawTools: mocks.create }));
vi.mock('../../openclaw_runtime/src/gateway/session-utils', () => ({ loadSessionEntry: () => ({ entry: { sessionId: 'sender-generation' } }) }));
import { resolveGatewayScopedTools } from '../../openclaw_runtime/src/gateway/tool-resolution';

describe('reference invocation sandbox boundary', () => {
  it('inherits the actual sender sandbox and filters denied tools', () => {
    const result = resolveGatewayScopedTools({ sessionKey: 'agent:main:sender', cfg: {
      agents: { defaults: { sandbox: { mode: 'all' } } },
      tools: { sandbox: { tools: { allow: ['sessions_history'], deny: ['write'] } } },
    } });
    expect(mocks.create).toHaveBeenLastCalledWith(expect.objectContaining({ sandboxed: true, agentSessionKey: 'agent:main:sender' }));
    expect(result.tools.map(tool => tool.name)).toEqual(['sessions_history']);
  });
});
