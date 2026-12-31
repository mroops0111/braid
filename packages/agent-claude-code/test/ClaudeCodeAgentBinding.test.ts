import type { AgentSpawnInput } from '@braidhq/core'
import type {
  AbsolutePath,
  AgentBindingDescriptor,
  AgentId,
  AgentKind,
  OntologyId,
  ProductManifest,
  SkillId,
  SkillManifest as SkillManifestData,
  SourceId,
  SourceRole,
  StorageKind,
  WorkspaceId,
} from '@braidhq/schema'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SkillManifest, Workspace } from '@braidhq/core'
import { McpServerId } from '@braidhq/schema'
import { describe, expect, it } from 'vitest'
import { ClaudeCodeAgentBinding } from '../src/ClaudeCodeAgentBinding.js'

const descriptor: AgentBindingDescriptor = {
  id: 'claude-opus' as AgentId,
  kind: 'claude-code' as AgentKind,
  model: 'opus',
  effort: 'high',
  extraArgs: ['--verbose-stream'],
  env: { FOO: 'bar' },
}

function buildWorkspace(): Workspace {
  const manifest: ProductManifest = {
    name: 'ws-1',
    version: '0.0.0',
    ontologyId: 'ddd' as OntologyId,
    sources: [{
      kind: 'filesystem',
      id: 'code-api' as SourceId,
      role: 'secondary' as SourceRole,
      name: 'api',
      path: '/abs/code/api' as AbsolutePath,
    }],
    mcpServers: [],
    storage: { kind: 'in-memory' as StorageKind, config: {} },
  }
  return new Workspace({
    id: 'ws-1' as WorkspaceId,
    rootPath: '/abs/ws' as AbsolutePath,
    productManifest: manifest,
  })
}

function buildSkillManifest(extensionPath?: AbsolutePath): SkillManifest {
  const data: SkillManifestData = {
    id: 'braid:ask' as SkillId,
    origin: 'builtin',
    path: '/abs/skills/ask/SKILL.md' as AbsolutePath,
    frontmatter: {
      name: 'ask',
      description: 'test skill',
      disableModelInvocation: false,
      braid: { requiredEnv: [], requiredMcpServers: [], allowedRoles: ['owner', 'maintainer'] },
    },
    ...(extensionPath ? { extensionPath } : {}),
  }
  return new SkillManifest(data)
}

function makeInput(overrides: Partial<AgentSpawnInput> = {}): AgentSpawnInput {
  return {
    skillId: 'braid:ask' as SkillId,
    messages: [{ role: 'user', content: 'what is voidTask' }],
    workspace: buildWorkspace(),
    manifest: buildSkillManifest(),
    apiUrl: 'http://localhost:4321',
    mcpServers: [],
    sessionDir: '/tmp/sess' as AbsolutePath,
    skillBundleDirs: [],
    standingInstructions: [],
    ...overrides,
  }
}

describe('ClaudeCodeAgentBinding', () => {
  it('assembles claude CLI args with model, effort, extra args, and code source --add-dir', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)

    const result = await binding.resolveSpawn(makeInput())

    expect(result.bin).toBe('claude')
    expect(result.args).toContain('-p')
    expect(result.args).toContain('--model')
    expect(result.args).toContain('opus')
    expect(result.args).toContain('--effort')
    expect(result.args).toContain('high')
    expect(result.args).toContain('--add-dir')
    expect(result.args).toContain('/abs/code/api')
    expect(result.args).toContain('--verbose-stream')
    // Blocks land near the end, so the text being typed is all a reader has.
    expect(result.args).toContain('--include-partial-messages')
  })

  it('appends --plugin-dir once per staged skill bundle', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)

    const result = await binding.resolveSpawn(makeInput({
      skillBundleDirs: ['/tmp/sess/.skill-bundles/braid', '/tmp/sess/.skill-bundles/ddd'],
    }))

    const pluginDirIdx = result.args.reduce<number[]>((acc, arg, i) => {
      if (arg === '--plugin-dir')
        acc.push(i)
      return acc
    }, [])
    expect(pluginDirIdx).toHaveLength(2)
    expect(pluginDirIdx.map(i => result.args[i + 1])).toEqual([
      '/tmp/sess/.skill-bundles/braid',
      '/tmp/sess/.skill-bundles/ddd',
    ])
  })

  it('writes an mcp config file and points claude at it when servers are provided', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)
    const dir = await mkdtemp(join(tmpdir(), 'braid-mcp-'))

    const result = await binding.resolveSpawn(makeInput({
      sessionDir: dir as AbsolutePath,
      mcpServers: [{ id: McpServerId.parse('braid-core'), transport: 'stdio', command: 'uvx', args: [] }],
    }))

    expect(result.args).toContain('--mcp-config')
    expect(result.args).toContain(join(dir, '.braid-mcp-ws-1.json'))
    // Strict, so the operator's global ~/.claude.json servers do not merge in.
    expect(result.args).toContain('--strict-mcp-config')
  })

  it('omits --mcp-config when no servers are provided', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)
    const result = await binding.resolveSpawn(makeInput())
    expect(result.args).not.toContain('--mcp-config')
    expect(result.args).not.toContain('--strict-mcp-config')
  })

  it('forwards workspace path, workspace id, api url, and descriptor env into the child env', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)

    const result = await binding.resolveSpawn(makeInput({ messages: [{ role: 'user', content: '' }] }))

    expect(result.env.BRAID_WORKSPACE).toBe('/abs/ws')
    expect(result.env.BRAID_WORKSPACE_ID).toBe('ws-1')
    expect(result.env.BRAID_API_URL).toBe('http://localhost:4321')
    expect(result.env.FOO).toBe('bar')
  })

  it('invokes the plain slash command when the skill has no extension', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)

    const result = await binding.resolveSpawn(makeInput())

    const prompt = result.args[result.args.indexOf('-p') + 1]
    expect(prompt).toBe('/braid:ask what is voidTask')
  })

  it('points claude at the EXTEND.md path (not inlined) outside the skill\'s arguments', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)
    const extendPath = '/abs/ws/skill-extensions/braid-ask/EXTEND.md' as AbsolutePath

    const result = await binding.resolveSpawn(makeInput({ manifest: buildSkillManifest(extendPath) }))

    expect(result.args[result.args.indexOf('-p') + 1]).toBe('/braid:ask what is voidTask')
    expect(result.args[result.args.indexOf('--append-system-prompt') + 1]).toContain(extendPath)
  })

  it('tells claude the workspace\'s standing instructions outside the skill\'s arguments, on every run', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)
    const instruction = 'Write for people in zh-Hant.'

    const opened = await binding.resolveSpawn(makeInput({ standingInstructions: [instruction] }))
    const resumed = await binding.resolveSpawn(makeInput({ standingInstructions: [instruction], conversationId: 'sess-1' }))

    expect(opened.args[opened.args.indexOf('-p') + 1]).toBe('/braid:ask what is voidTask')
    expect(opened.args[opened.args.indexOf('--append-system-prompt') + 1]).toBe(instruction)
    expect(resumed.args[resumed.args.indexOf('--append-system-prompt') + 1]).toBe(instruction)
  })

  it('adds no system prompt when the workspace says nothing', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)

    const result = await binding.resolveSpawn(makeInput())

    expect(result.args).not.toContain('--append-system-prompt')
  })

  it('drops the slash command on resume', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)

    const result = await binding.resolveSpawn(makeInput({
      messages: [
        { role: 'user', content: 'what is voidTask' },
        { role: 'assistant', content: 'It archives a task.' },
        { role: 'user', content: 'follow-up question' },
      ],
      manifest: buildSkillManifest('/abs/ws/skill-extensions/braid-ask/EXTEND.md' as AbsolutePath),
      conversationId: 'sess-1',
    }))

    const prompt = result.args[result.args.indexOf('-p') + 1]
    expect(prompt).toBe('follow-up question')
    expect(result.args).toContain('--resume')
  })

  // The point of the port carrying messages rather than a session id.
  // An agent holding no conversation of its own gets the exchange in the prompt,
  // and the caller never had to know which kind of agent it was talking to.
  it('replays the exchange in the prompt when no conversation handle exists', async () => {
    const binding = new ClaudeCodeAgentBinding(descriptor)

    const result = await binding.resolveSpawn(makeInput({
      messages: [
        { role: 'user', content: 'what is voidTask' },
        { role: 'assistant', content: 'It archives a task.' },
        { role: 'user', content: 'and who may call it' },
      ],
    }))

    const prompt = result.args[result.args.indexOf('-p') + 1]!
    expect(prompt).toContain('/braid:ask what is voidTask')
    expect(prompt).toContain('Assistant: It archives a task.')
    expect(prompt).toContain('User: and who may call it')
    expect(result.args).not.toContain('--resume')
  })

  it('throws when the binding descriptor is not claude-code', () => {
    expect(() => new ClaudeCodeAgentBinding({
      ...descriptor,
      kind: 'anthropic-api' as AgentKind,
    })).toThrow(/claude-code/)
  })
})
