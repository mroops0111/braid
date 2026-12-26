import type { AbsolutePath, AgentBindingDescriptor, OutputForm, RenderCallName, SkillAgentOverride, SkillCategory, SkillEvent, SkillId, SkillRunId, SourceRoleDescriptor, WorkspaceEvent } from '@braidhq/schema'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeCodeAgentBinding } from '@braidhq/agent-claude-code'
import {
  type AgentBinding,
  ConflictError,
  ServiceUnavailableError,
  SkillManifest,
  type SkillRegistry,
  type SkillRunner as SkillRunnerPort,
  type Workspace,
  type WorkspaceEventBus,
} from '@braidhq/core'
import { ProposalId, UserId } from '@braidhq/schema'
import { T0 } from '@braidhq/test-utils'
import { describe, expect, it } from 'vitest'
import { FsRunRepository } from '../../../src/infrastructure/skill/FsRunRepository.js'
import { SubprocessSkillRunner, type SubprocessSkillRunnerDeps } from '../../../src/infrastructure/skill/SubprocessSkillRunner.js'
import { DEFAULT_AGENT_BINDING, makeWorkspace } from '../../helpers/fakes.js'
import { createMockSpawn, type MockSpawnRecord, type MockSpawnScript } from '../../helpers/mockSpawn.js'
import { makeSkillFileContents } from '../../helpers/skillFixtures.js'

const SKILL_ID = 'braid:ask' as SkillId
const STARTED_BY = UserId.parse('tester')

interface BuildRunnerInput {
  readonly rootPath: AbsolutePath
  readonly sequence?: readonly MockSpawnScript[]
  readonly cleanupSession?: boolean
  readonly referenceDirs?: readonly { skillNamespace: string, path: AbsolutePath }[]
  readonly eventBus?: WorkspaceEventBus
  readonly clock?: () => string
  readonly runRepository?: FsRunRepository
  readonly skillRegistry?: SkillRegistry
  readonly skillAgent?: SkillAgentOverride
  readonly buildAgentBinding?: (descriptor: AgentBindingDescriptor) => AgentBinding
  readonly coreGateway?: { specUrlFor: (category: SkillCategory, form: OutputForm, calls: readonly RenderCallName[]) => string, uvxBin?: string }
  readonly resolveSourceRoles?: (workspace: Workspace) => readonly SourceRoleDescriptor[]
  readonly renderWritingStyle?: (workspace: Workspace) => Promise<string>
  readonly category?: SkillCategory
  readonly forms?: readonly OutputForm[]
  readonly calls?: readonly RenderCallName[]
  readonly discardRunDrafts?: SubprocessSkillRunnerDeps['discardRunDrafts']
}

interface BuiltRunner {
  readonly runner: SubprocessSkillRunner
  readonly workspace: Workspace
  readonly invocations: readonly MockSpawnRecord[]
  readonly skillRegistry: SkillRegistry
  readonly runRepository: FsRunRepository
  /** Releases every process scripted with `hold`. */
  readonly endAll: () => void
}

async function buildRunner(input: BuildRunnerInput): Promise<BuiltRunner> {
  const skillRegistry = input.skillRegistry ?? await makeSkillRegistry(input.rootPath, {
    ...(input.skillAgent ? { agent: input.skillAgent } : {}),
    ...(input.category ? { category: input.category } : {}),
    ...(input.forms ? { forms: input.forms } : {}),
    ...(input.calls ? { calls: input.calls } : {}),
  })
  const runRepository = input.runRepository ?? new FsRunRepository()
  const { spawn, invocations, endAll } = createMockSpawn(input.sequence ?? [{ stdoutLines: [], exitCode: 0 }])
  const runner = new SubprocessSkillRunner({
    skillRegistry,
    buildAgentBinding: input.buildAgentBinding ?? (descriptor => new ClaudeCodeAgentBinding(descriptor)),
    defaultAgent: DEFAULT_AGENT_BINDING,
    apiUrl: 'http://localhost:4321',
    runRepository,
    spawn,
    ...(input.cleanupSession !== undefined ? { cleanupSession: input.cleanupSession } : {}),
    ...(input.referenceDirs ? { referenceDirs: [...input.referenceDirs] } : {}),
    ...(input.eventBus ? { eventBus: input.eventBus } : {}),
    ...(input.clock ? { clock: input.clock } : {}),
    ...(input.coreGateway ? { coreGateway: input.coreGateway } : {}),
    ...(input.resolveSourceRoles ? { resolveSourceRoles: input.resolveSourceRoles } : {}),
    ...(input.discardRunDrafts ? { discardRunDrafts: input.discardRunDrafts } : {}),
    ...(input.renderWritingStyle ? { renderWritingStyle: input.renderWritingStyle } : {}),
  })
  const workspace = makeWorkspace({ rootPath: input.rootPath })
  return { runner, workspace, invocations, skillRegistry, runRepository, endAll }
}

async function makeWorkspaceRoot(): Promise<AbsolutePath> {
  return (await mkdtemp(join(tmpdir(), 'braid-runner-'))) as AbsolutePath
}

async function makeSkillRegistry(skillSourceParent: AbsolutePath, declares: {
  readonly agent?: SkillAgentOverride
  readonly category?: SkillCategory
  readonly forms?: readonly OutputForm[]
  readonly calls?: readonly RenderCallName[]
} = {}): Promise<SkillRegistry> {
  // Materialise a real SKILL.md so the runner's session-dir builder can symlink it.
  // Tests that don't care about the session-dir layout still get a valid manifest.
  const skillDir = join(skillSourceParent, 'ask')
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), makeSkillFileContents({ name: 'ask' }), 'utf-8')
  const manifest = new SkillManifest({
    id: SKILL_ID,
    origin: 'builtin',
    path: join(skillDir, 'SKILL.md') as AbsolutePath,
    frontmatter: {
      name: 'ask',
      description: 'a',
      disableModelInvocation: false,
      braid: {
        requiredEnv: [],
        requiredMcpServers: [],
        allowedRoles: ['owner', 'maintainer'],
        ...(declares.agent ? { agent: declares.agent } : {}),
        ...(declares.category ? { category: declares.category } : {}),
        ...(declares.forms || declares.calls
          ? {
              output: {
                forms: [...(declares.forms ?? ['blocks'])],
                ...(declares.calls ? { calls: [...declares.calls] } : {}),
                requiredCalls: [],
                maxRetries: 1,
              },
            }
          : {}),
      },
    },
  })
  return {
    list: async () => [manifest],
    find: async () => manifest,
    get: async () => manifest,
  }
}

async function collectRunEvents(
  runner: SkillRunnerPort,
  workspace: Workspace,
  args: string,
  options?: { resumeSessionId?: string },
): Promise<{ runId: SkillRunId, events: SkillEvent[] }> {
  const runId = await runner.start(workspace, SKILL_ID, args, { startedBy: STARTED_BY, ...options })
  const events: SkillEvent[] = []
  await new Promise<void>((resolve) => {
    const sub = runner.subscribe(runId, (event) => {
      events.push(event)
      if (event.type === 'completed' || event.type === 'error') {
        sub.unsubscribe()
        queueMicrotask(resolve)
      }
    })
  })
  return { runId, events }
}

/** Every event of one run, through its completion, errors included. */
async function collectUntilCompleted(runner: SkillRunnerPort, workspace: Workspace): Promise<{ runId: SkillRunId, events: SkillEvent[] }> {
  const runId = await runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY })
  const events: SkillEvent[] = []
  await new Promise<void>((resolve) => {
    const sub = runner.subscribe(runId, (event) => {
      events.push(event)
      if (event.type === 'completed') {
        sub.unsubscribe()
        queueMicrotask(resolve)
      }
    })
  })
  return { runId, events }
}

describe('SubprocessSkillRunner', () => {
  it('emits started → mapped stream events → completed in order', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      sequence: [{
        stdoutLines: [
          JSON.stringify({ type: 'text', text: 'hi' }),
          JSON.stringify({ type: 'tool_use', name: 'Read', input: { path: '/x' } }),
        ],
        exitCode: 0,
      }],
      clock: () => T0,
    })

    const { events } = await collectRunEvents(runner, workspace, '')

    expect(events.map(event => event.type)).toEqual(['started', 'message', 'tool-call', 'completed'])
    expect(invocations).toHaveLength(1)
    expect(invocations[0]?.command).toBe('claude')
  })

  // The graph only accumulates, so two builds against it race, each reading a snapshot the other is changing.
  // Refused at the runner because every path that starts a run comes through.
  it('refuses a second build run while one is already going', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace } = await buildRunner({
      rootPath,
      category: 'build',
      sequence: [{ stdoutLines: [], exitCode: 0, hold: true }],
    })

    await runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY })
    await expect(runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY }))
      .rejects
      .toThrow(ConflictError)
  })

  // Answering reads the graph rather than adding to it, so it never waits,
  // and a long bootstrap does not lock the workspace out of questions.
  it('lets an answer run start beside a build', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace } = await buildRunner({
      rootPath,
      category: 'ask',
      sequence: [{ stdoutLines: [], exitCode: 0, hold: true }, { stdoutLines: [], exitCode: 0 }],
    })

    await runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY })
    await expect(runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY })).resolves.toBeDefined()
  })

  it('merges a skill agent override onto the server default', async () => {
    const rootPath = await makeWorkspaceRoot()
    let captured: AgentBindingDescriptor | undefined
    const { runner, workspace } = await buildRunner({
      rootPath,
      skillAgent: { effort: 'low', model: 'haiku' },
      buildAgentBinding: (descriptor) => {
        captured = descriptor
        return new ClaudeCodeAgentBinding(descriptor)
      },
    })

    await collectRunEvents(runner, workspace, '')

    // Override wins for effort / model, kind inherits the server default.
    expect(captured?.effort).toBe('low')
    expect(captured?.model).toBe('haiku')
    expect(captured?.kind).toBe(DEFAULT_AGENT_BINDING.kind)
  })

  it('stages each namespace as one bundle holding both its skills and its reference docs', async () => {
    const rootPath = await makeWorkspaceRoot()
    const sharedDir = join(rootPath, 'shared')
    await mkdir(sharedDir, { recursive: true })
    await writeFile(join(sharedDir, 'api-routes.md'), '# API routes', 'utf-8')

    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      cleanupSession: false,
      referenceDirs: [{ skillNamespace: 'braid', path: sharedDir as AbsolutePath }],
    })

    await collectRunEvents(runner, workspace, '')

    const sessionCwd = invocations[0]?.options.cwd as string
    expect(sessionCwd).toContain('.braid-sessions/')
    expect(sessionCwd.startsWith(rootPath)).toBe(true)

    // The `braid:ask` skill stages as plugin `braid`, verb dir `ask`,
    // plus a .claude-plugin/plugin.json manifest naming the namespace.
    const pluginRoot = join(sessionCwd, '.skill-bundles', 'braid')
    const pluginManifest = JSON.parse(
      await readFile(join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf-8'),
    ) as { name: string }
    expect(pluginManifest.name).toBe('braid')
    const verbDirs = await readdir(join(pluginRoot, 'skills'))
    expect(verbDirs).toContain('ask')

    // Reference docs mount inside that same bundle, not in a parallel tree,
    // so everything the `braid` namespace owns lives under one directory.
    const referenceMount = join(pluginRoot, 'reference')
    expect(await readdir(referenceMount)).toContain('api-routes.md')

    // The binding is pointed at the bundle via --plugin-dir.
    const spawnArgs = invocations[0]!.args
    const pluginDirIdx = spawnArgs.indexOf('--plugin-dir')
    expect(pluginDirIdx).toBeGreaterThan(-1)
    expect(spawnArgs[pluginDirIdx + 1]).toBe(pluginRoot)

    // The absolute mount path reaches the skill as env, so no prompt writes it.
    expect(invocations[0]!.options.env?.BRAID_SHARED_REFERENCE).toBe(referenceMount)
  })

  it('injects BRAID_ONTOLOGY_REFERENCE for the workspace ontology namespace only', async () => {
    const rootPath = await makeWorkspaceRoot()
    const ontologyDir = join(rootPath, 'ddd-reference')
    await mkdir(ontologyDir, { recursive: true })
    await writeFile(join(ontologyDir, 'concept.md'), '# concept', 'utf-8')

    // makeWorkspace defaults to ontologyId `ddd`, so the `ddd` mount is active.
    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      cleanupSession: false,
      referenceDirs: [
        { skillNamespace: 'ddd', path: ontologyDir as AbsolutePath },
        { skillNamespace: 'unused-ontology', path: ontologyDir as AbsolutePath },
      ],
    })

    await collectRunEvents(runner, workspace, '')

    const sessionCwd = invocations[0]?.options.cwd as string
    const env = invocations[0]!.options.env
    expect(env?.BRAID_ONTOLOGY_REFERENCE).toBe(join(sessionCwd, '.skill-bundles', 'ddd', 'reference'))
    // Core shipped no reference dir in this run, so the shared var stays unset.
    expect(env?.BRAID_SHARED_REFERENCE).toBeUndefined()
  })

  // A draft is work nobody has seen, and the run was the only one who could finish it.
  // Ending quietly would read as a run that had nothing to propose.
  it('says a draft its run left holding changes was discarded, before the run completes', async () => {
    const asked: SkillRunId[] = []
    const discardRunDrafts = async (runId: SkillRunId) => {
      asked.push(runId)
      return asked.length === 1 ? [{ id: ProposalId.parse('proposal-left'), changeCount: 1 }] : []
    }
    const { runner, workspace } = await buildRunner({ rootPath: await makeWorkspaceRoot(), discardRunDrafts })

    const { runId, events } = await collectUntilCompleted(runner, workspace)

    expect(events.at(-1)?.type).toBe('completed')
    expect(events.filter(event => event.type === 'error')).toEqual([
      expect.objectContaining({ message: expect.stringContaining('"proposal-left", which held 1 change.') }),
    ])
    expect(asked[0]).toBe(runId)
  })

  it('completes the run as failed when throwing its drafts away fails, saying why', async () => {
    const discardRunDrafts = async () => {
      throw new Error('store unavailable')
    }
    const { runner, workspace } = await buildRunner({ rootPath: await makeWorkspaceRoot(), discardRunDrafts })

    const { events } = await collectUntilCompleted(runner, workspace)

    expect(events.map(event => event.type)).toEqual(['started', 'error', 'completed'])
    expect(events[1]).toMatchObject({ message: expect.stringContaining('store unavailable') })
  })

  it('writes the workspace\'s writing style into the session, and names it in BRAID_WRITING_STYLE', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      cleanupSession: false,
      renderWritingStyle: async () => '# Writing Style\n',
    })

    await collectRunEvents(runner, workspace, '')

    const path = invocations[0]!.options.env?.BRAID_WRITING_STYLE
    expect(path).toBe(join(invocations[0]?.options.cwd as string, 'writing-style.md'))
    expect(await readFile(path!, 'utf-8')).toBe('# Writing Style\n')
  })

  it('forwards non-zero subprocess exit code into the completed event', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace } = await buildRunner({
      rootPath,
      sequence: [{ stdoutLines: [], exitCode: 137 }],
    })

    const { events } = await collectRunEvents(runner, workspace, '')

    const completed = events.find(event => event.type === 'completed')
    expect(completed && 'exitCode' in completed ? completed.exitCode : undefined).toBe(137)
  })

  it('fails fast when the braid-core gateway pre-flight rejects the spec', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      coreGateway: { specUrlFor: (category, form, calls) => `http://localhost:4321/openapi/runs/${category}/${form}/openapi.json?calls=${calls.join(',')}` },
      sequence: [{ stdoutLines: ['Invalid, ParameterInfo schema_type'], exitCode: 1 }],
    })

    await expect(runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY })).rejects.toThrow(ServiceUnavailableError)
    // Only the gateway probe ran, no agent was spawned.
    expect(invocations).toHaveLength(1)
    expect(invocations[0]!.args).toContain('--dry-run')
  })

  it('runs the gateway pre-flight, then spawns the agent when it passes', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      coreGateway: { specUrlFor: (category, form, calls) => `http://localhost:4321/openapi/runs/${category}/${form}/openapi.json?calls=${calls.join(',')}` },
      sequence: [{ stdoutLines: [], exitCode: 0 }, { stdoutLines: [], exitCode: 0 }],
    })

    await runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY })
    expect(invocations).toHaveLength(2)
    expect(invocations[0]!.args).toEqual(expect.arrayContaining(['openapi-mcp-gateway', '--dry-run']))
  })

  it('pins the gateway release in the pre-flight and in the agent\'s MCP entry, since 1.0 renamed the flags Braid passes', async () => {
    const rootPath = await makeWorkspaceRoot()
    let gatewayArgs: readonly string[] | undefined
    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      coreGateway: { specUrlFor: (category, form, calls) => `http://localhost:4321/openapi/runs/${category}/${form}/openapi.json?calls=${calls.join(',')}` },
      sequence: [{ stdoutLines: [], exitCode: 0 }, { stdoutLines: [], exitCode: 0 }],
      buildAgentBinding: (descriptor) => {
        const inner = new ClaudeCodeAgentBinding(descriptor)
        return {
          descriptor: inner.descriptor,
          parseLine: (line, now) => inner.parseLine(line, now),
          resolveSpawn: async (input) => {
            const core = input.mcpServers.find(server => server.id === 'braid-core')
            gatewayArgs = core?.transport === 'stdio' ? core.args : undefined
            return inner.resolveSpawn(input)
          },
        }
      },
    })

    await runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY })

    const pinned = ['--from', 'openapi-mcp-gateway<1', 'openapi-mcp-gateway']
    expect(invocations[0]!.args.slice(0, 3)).toEqual(pinned)
    expect(gatewayArgs?.slice(0, 3)).toEqual(pinned)
  })

  it('hands the agent the language the workspace writes for people in', async () => {
    const rootPath = await makeWorkspaceRoot()
    let instructions: readonly string[] | undefined
    const { runner } = await buildRunner({
      rootPath,
      buildAgentBinding: (descriptor) => {
        const inner = new ClaudeCodeAgentBinding(descriptor)
        return {
          descriptor: inner.descriptor,
          parseLine: (line, now) => inner.parseLine(line, now),
          resolveSpawn: async (input) => {
            instructions = input.instructions
            return inner.resolveSpawn(input)
          },
        }
      },
    })

    await runner.start(makeWorkspace({ rootPath, language: 'zh-Hant' }), SKILL_ID, '', { startedBy: STARTED_BY })

    expect(instructions).toHaveLength(1)
    expect(instructions?.[0]).toContain('zh-Hant')
  })

  it('points the gateway at the loopback API, since the spec names the public one', async () => {
    const rootPath = await makeWorkspaceRoot()
    let gatewayArgs: readonly string[] | undefined
    const { runner, workspace } = await buildRunner({
      rootPath,
      coreGateway: { specUrlFor: (category, form, calls) => `http://localhost:4321/openapi/runs/${category}/${form}/openapi.json?calls=${calls.join(',')}` },
      sequence: [{ stdoutLines: [], exitCode: 0 }, { stdoutLines: [], exitCode: 0 }],
      buildAgentBinding: (descriptor) => {
        const inner = new ClaudeCodeAgentBinding(descriptor)
        return {
          descriptor: inner.descriptor,
          parseLine: (line, now) => inner.parseLine(line, now),
          resolveSpawn: async (input) => {
            const core = input.mcpServers.find(server => server.id === 'braid-core')
            gatewayArgs = core?.transport === 'stdio' ? core.args : undefined
            return inner.resolveSpawn(input)
          },
        }
      },
    })

    await runner.start(workspace, SKILL_ID, '', { startedBy: STARTED_BY })

    // A host behind a proxy cannot reach itself by its public name,
    // so the flag has to name the address the runner itself was given.
    const flagIndex = gatewayArgs?.indexOf('--base-url') ?? -1
    expect(flagIndex).toBeGreaterThanOrEqual(0)
    expect(gatewayArgs?.[flagIndex + 1]).toBe('http://localhost:4321')
  })

  it('records who started the run, so a shared history names its author', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, runRepository } = await buildRunner({ rootPath })

    const runId = await runner.start(workspace, SKILL_ID, 'who asked', {
      startedBy: UserId.parse('user-abc'),
    })

    const records = await runRepository.listRecords(workspace)
    expect(records.find(record => record.runId === runId)?.startedBy).toBe('user-abc')
  })

  it('maps nested stream-json (system + assistant + result) into the public SkillEvent shape', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace } = await buildRunner({
      rootPath,
      sequence: [{
        stdoutLines: [
          JSON.stringify({ type: 'system', subtype: 'init', cwd: '/tmp' }),
          JSON.stringify({
            type: 'assistant',
            message: { content: [
              { type: 'thinking', thinking: 'hidden' },
              { type: 'text', text: 'Found 3 nodes.' },
              { type: 'tool_use', id: 't1', name: 'Read', input: { path: '/PRODUCT.md' } },
            ] },
          }),
          JSON.stringify({
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: 'This workspace tracks the order pipeline.',
          }),
        ],
        exitCode: 0,
      }],
      clock: () => T0,
    })

    const { events } = await collectRunEvents(runner, workspace, '')

    // The result envelope restates the assistant's text, so it emits no second message.
    // Only the assistant's own text reaches a reader.
    expect(events.map(event => event.type)).toEqual(['started', 'thinking', 'message', 'tool-call', 'completed'])
    const thinking = events[1]
    expect(thinking && 'text' in thinking ? thinking.text : undefined).toBe('hidden')
    const message = events[2]
    expect(message && 'text' in message ? message.text : undefined).toBe('Found 3 nodes.')
    const toolCall = events[3]
    expect(toolCall && 'tool' in toolCall ? toolCall.tool : undefined).toBe('Read')
  })

  describe('the form a run produces', () => {
    it('records blocks when the caller asked for nothing', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, runRepository } = await buildRunner({ rootPath })

      const runId = await runner.start(workspace, SKILL_ID, 'what is X', { startedBy: STARTED_BY })

      const record = (await runRepository.listRecords(workspace)).find(entry => entry.runId === runId)
      expect(record?.outputForm).toBe('blocks')
    })

    it('points the gateway at a spec with no render operations', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, invocations } = await buildRunner({
        rootPath,
        forms: ['blocks', 'prose'],
        coreGateway: { specUrlFor: (category, form, calls) => `http://localhost:4321/openapi/runs/${category}/${form}/openapi.json?calls=${calls.join(',')}` },
        sequence: [{ stdoutLines: [], exitCode: 0 }, { stdoutLines: [], exitCode: 0 }],
      })

      await runner.start(workspace, SKILL_ID, 'what is X', { startedBy: STARTED_BY, outputForm: 'prose' })

      const spec = invocations.flatMap(invocation => invocation.args).find(arg => arg.includes('/openapi/runs/'))
      expect(spec).toContain('/prose/')
    })

    // The spec holds no render operation, so this is unreachable through the gateway.
    // It is refused here for anything arriving by another route.
    it('refuses to render on a run that produces no blocks', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace } = await buildRunner({ rootPath, forms: ['blocks', 'prose'] })

      const runId = await runner.start(workspace, SKILL_ID, 'what is X', { startedBy: STARTED_BY, outputForm: 'prose' })

      await expect(runner.emitBlock(runId, {
        call: 'showAnswer',
        audiences: [],
        markdown: 'the answer again',
      })).rejects.toThrow(ConflictError)
    })

    // Asking cannot reach a form the skill never offered,
    // which is what keeps a skill whose blocks are its product rendering.
    it('ignores a form the skill never declared', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, runRepository } = await buildRunner({ rootPath })

      const runId = await runner.start(workspace, SKILL_ID, 'write it up', { startedBy: STARTED_BY, outputForm: 'prose' })

      const record = (await runRepository.listRecords(workspace)).find(entry => entry.runId === runId)
      expect(record?.outputForm).toBe('blocks')
    })

    // The skill's declaration reaches the gateway, since the spec is what makes a call absent rather than discouraged.
    it('points the gateway at the calls its skill declared', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, invocations } = await buildRunner({
        rootPath,
        calls: ['showTrace', 'showAnswer'],
        coreGateway: { specUrlFor: (category, form, calls) => `http://localhost:4321/openapi/runs/${category}/${form}/openapi.json?calls=${calls.join(',')}` },
        sequence: [{ stdoutLines: [], exitCode: 0 }, { stdoutLines: [], exitCode: 0 }],
      })

      await runner.start(workspace, SKILL_ID, 'what is X', { startedBy: STARTED_BY })

      const spec = invocations.flatMap(invocation => invocation.args).find(arg => arg.includes('/openapi/runs/'))
      expect(spec).toContain('calls=showAnswer,showTrace')
    })

    it('asks for no call at all on a run that renders nothing', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, invocations } = await buildRunner({
        rootPath,
        forms: ['blocks', 'prose'],
        calls: ['showTrace', 'showAnswer'],
        coreGateway: { specUrlFor: (category, form, calls) => `http://localhost:4321/openapi/runs/${category}/${form}/openapi.json?calls=${calls.join(',')}` },
        sequence: [{ stdoutLines: [], exitCode: 0 }, { stdoutLines: [], exitCode: 0 }],
      })

      await runner.start(workspace, SKILL_ID, 'what is X', { startedBy: STARTED_BY, outputForm: 'prose' })

      const spec = invocations.flatMap(invocation => invocation.args).find(arg => arg.includes('/openapi/runs/'))
      expect(spec).toContain('calls=')
      expect(spec).not.toContain('showAnswer')
    })

    // Told rather than left to be inferred.
    // A prompt left to notice the render tools were gone goes looking,
    // and where tools are searched rather than listed, that search spends several calls to reach what this states.
    it('tells the run which form it was settled on', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, invocations } = await buildRunner({ rootPath, forms: ['blocks', 'prose'] })

      await runner.start(workspace, SKILL_ID, 'what is X', { startedBy: STARTED_BY, outputForm: 'prose' })

      expect(invocations[0]!.options.env?.BRAID_OUTPUT_FORM).toBe('prose')
    })

    it('tells a rendering run the same way, so the prompt reads one thing', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, invocations } = await buildRunner({ rootPath })

      await runner.start(workspace, SKILL_ID, 'what is X', { startedBy: STARTED_BY })

      expect(invocations[0]!.options.env?.BRAID_OUTPUT_FORM).toBe('blocks')
    })

    // Rendering is paid for by whoever produces it,
    // so a batch or a reactor cycle stops paying for a surface nobody opens.
    it('leaves the render calls behind when nobody is watching', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, runRepository } = await buildRunner({ rootPath, forms: ['blocks', 'prose'] })

      const runId = await runner.start(workspace, SKILL_ID, 'extract it', { startedBy: STARTED_BY, unattended: true })

      const record = (await runRepository.listRecords(workspace)).find(entry => entry.runId === runId)
      expect(record?.outputForm).toBe('prose')
    })

    // Blocks that are the artefact rather than a rendering are still owed, even when the run has no reader at all.
    it('still renders with nobody watching when blocks are all the skill offers', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace, runRepository } = await buildRunner({ rootPath })

      const runId = await runner.start(workspace, SKILL_ID, 'write it up', { startedBy: STARTED_BY, unattended: true })

      const record = (await runRepository.listRecords(workspace)).find(entry => entry.runId === runId)
      expect(record?.outputForm).toBe('blocks')
    })
  })

  it('carries the original args and resumed=false on the started event for a fresh run', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace } = await buildRunner({ rootPath })

    const { events } = await collectRunEvents(runner, workspace, 'what is X')

    const started = events.find(event => event.type === 'started')
    expect(started && 'args' in started ? started.args : undefined).toBe('what is X')
    expect(started && 'resumed' in started ? started.resumed : undefined).toBe(false)
  })

  it('reuses the same session dir on a resumed turn within the same process', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      cleanupSession: false,
      sequence: [
        { stdoutLines: [JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' })], exitCode: 0 },
        { stdoutLines: [], exitCode: 0 },
      ],
    })

    await collectRunEvents(runner, workspace, 'first')
    await collectRunEvents(runner, workspace, 'follow up', { resumeSessionId: 'sess-1' })

    const firstCwd = invocations[0]!.options.cwd as string
    const secondCwd = invocations[1]!.options.cwd as string
    expect(firstCwd).toContain('.braid-sessions/')
    expect(secondCwd).toBe(firstCwd)
  })

  it('recovers the original session dir from RunRepository when the in-memory map is lost (server restart)', async () => {
    const rootPath = await makeWorkspaceRoot()
    const runRepository = new FsRunRepository()
    const skillRegistry = await makeSkillRegistry(rootPath)

    const before = await buildRunner({
      rootPath,
      cleanupSession: false,
      runRepository,
      skillRegistry,
      sequence: [
        { stdoutLines: [JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-r' })], exitCode: 0 },
      ],
    })
    await collectRunEvents(before.runner, before.workspace, 'first')

    // Fresh runner simulates a restart, the in-memory session map is empty,
    // but the JSONL run records still name the cwd the session came from.
    const after = await buildRunner({
      rootPath,
      cleanupSession: false,
      runRepository,
      skillRegistry,
      sequence: [{ stdoutLines: [], exitCode: 0 }],
    })
    await collectRunEvents(after.runner, after.workspace, 'follow up', { resumeSessionId: 'sess-r' })

    const firstCwd = before.invocations[0]!.options.cwd as string
    const secondCwd = after.invocations[0]!.options.cwd as string
    expect(secondCwd).toBe(firstCwd)
  })

  it('injects the resolved source roles as BRAID_SOURCE_ROLES for the spawned skill', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, invocations } = await buildRunner({
      rootPath,
      resolveSourceRoles: () => [
        { id: 'intent' as SourceRoleDescriptor['id'], label: { 'en': 'Intent', 'zh-Hant': '意圖' }, unitBearing: true, pathSegment: 'intents' },
        { id: 'code' as SourceRoleDescriptor['id'], label: 'Code', required: true, pathSegment: 'codebases' },
      ],
    })

    await collectRunEvents(runner, workspace, 'q')

    const injected = invocations[0]!.options.env?.BRAID_SOURCE_ROLES
    expect(injected).toBeDefined()
    // Labels resolve to their English string, and only declared fields survive.
    expect(JSON.parse(injected!)).toEqual([
      { id: 'intent', label: 'Intent', pathSegment: 'intents', unitBearing: true },
      { id: 'code', label: 'Code', pathSegment: 'codebases', unitBearing: false },
    ])
  })

  it('omits BRAID_SOURCE_ROLES when no source-role resolver is wired', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, invocations } = await buildRunner({ rootPath })

    await collectRunEvents(runner, workspace, 'q')

    expect(invocations[0]!.options.env?.BRAID_SOURCE_ROLES).toBeUndefined()
  })

  it('passes --resume to the binding and marks started.resumed=true when resumeSessionId is set', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace, invocations } = await buildRunner({ rootPath })

    const { events } = await collectRunEvents(runner, workspace, 'follow up', { resumeSessionId: 'abc-123' })

    const started = events.find(event => event.type === 'started')
    expect(started && 'resumed' in started ? started.resumed : undefined).toBe(true)

    const spawnArgs = invocations[0]!.args
    const resumeIdx = spawnArgs.indexOf('--resume')
    expect(resumeIdx).toBeGreaterThan(-1)
    expect(spawnArgs[resumeIdx + 1]).toBe('abc-123')
    // On a resumed turn the prompt arg drops the leading `/skill-name`.
    expect(spawnArgs[1]).toBe('follow up')
  })

  it('maps claude result with is_error=true into an error event', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace } = await buildRunner({
      rootPath,
      sequence: [{
        stdoutLines: [
          JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: 'Unknown command: /braid:ask' }),
        ],
        exitCode: 0,
      }],
      clock: () => T0,
    })

    const { events } = await collectRunEvents(runner, workspace, '')

    // collectRunEvents stops once an error arrives, completed may not yet be observed.
    expect(events.map(event => event.type).slice(0, 2)).toEqual(['started', 'error'])
    const errorEvent = events.find(event => event.type === 'error')
    expect(errorEvent && 'message' in errorEvent ? errorEvent.message : undefined).toBe('Unknown command: /braid:ask')
  })

  it('reports positionAtSubscribe matching the events already persisted when a late subscriber arrives', async () => {
    const rootPath = await makeWorkspaceRoot()
    const { runner, workspace } = await buildRunner({
      rootPath,
      sequence: [{ stdoutLines: [JSON.stringify({ type: 'text', text: 'hi' })], exitCode: 0 }],
    })

    const { runId } = await collectRunEvents(runner, workspace, '')

    // After completion the runner forgets active state,
    // but the position counter persists so a late subscriber sees the final count.
    const late = runner.subscribe(runId, () => {})
    expect(late.positionAtSubscribe).toBeGreaterThan(0)
    late.unsubscribe()
    expect(runner.isActive(runId)).toBe(false)
  })

  describe('WorkspaceEventBus integration', () => {
    function makeRecordingBus() {
      const events: WorkspaceEvent[] = []
      const waiters: { predicate: (events: readonly WorkspaceEvent[]) => boolean, resolve: () => void }[] = []
      const bus: WorkspaceEventBus = {
        publish: (event) => {
          events.push(event)
          for (let i = waiters.length - 1; i >= 0; i--) {
            const waiter = waiters[i]!
            if (waiter.predicate(events)) {
              waiters.splice(i, 1)
              waiter.resolve()
            }
          }
        },
        subscribe: () => () => {},
        subscribeAll: () => () => {},
      }
      const waitFor = (predicate: (events: readonly WorkspaceEvent[]) => boolean): Promise<void> => {
        if (predicate(events))
          return Promise.resolve()
        return new Promise<void>((resolve) => {
          waiters.push({ predicate, resolve })
        })
      }
      return { bus, events, waitFor }
    }

    it('publishes run.started + run.completed{outcome:success} on a clean exit', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { bus, events: busEvents, waitFor } = makeRecordingBus()
      const { runner, workspace } = await buildRunner({ rootPath, eventBus: bus })

      await collectRunEvents(runner, workspace, '')
      await waitFor(events => events.some(event => event.type === 'run.completed'))

      expect(busEvents.map(event => event.type)).toEqual(['run.started', 'run.completed'])
      const completed = busEvents[1]!
      if (completed.type === 'run.completed')
        expect(completed.outcome).toBe('success')
    })

    it('publishes outcome:error when the subprocess exits non-zero', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { bus, events: busEvents, waitFor } = makeRecordingBus()
      const { runner, workspace } = await buildRunner({
        rootPath,
        sequence: [{ stdoutLines: [], exitCode: 137 }],
        eventBus: bus,
      })

      await collectRunEvents(runner, workspace, '')
      await waitFor(events => events.some(event => event.type === 'run.completed'))

      const completed = busEvents.find(event => event.type === 'run.completed')!
      if (completed.type === 'run.completed')
        expect(completed.outcome).toBe('error')
    })

    it('publishes outcome:error when a SkillEvent of type error fires, even with exit 0', async () => {
      // Exit code 0 isn't enough to claim success, the skill itself reported a business-level failure mid-stream.
      const rootPath = await makeWorkspaceRoot()
      const { bus, events: busEvents, waitFor } = makeRecordingBus()
      const { runner, workspace } = await buildRunner({
        rootPath,
        sequence: [{
          stdoutLines: [
            JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: 'oops' }),
          ],
          exitCode: 0,
        }],
        eventBus: bus,
      })

      await collectRunEvents(runner, workspace, '')
      await waitFor(events => events.some(event => event.type === 'run.completed'))

      const completed = busEvents.find(event => event.type === 'run.completed')!
      if (completed.type === 'run.completed')
        expect(completed.outcome).toBe('error')
    })

    it('runs to completion when no eventBus is injected', async () => {
      const rootPath = await makeWorkspaceRoot()
      const { runner, workspace } = await buildRunner({ rootPath })

      await expect(collectRunEvents(runner, workspace, '')).resolves.toBeDefined()
    })
  })
})
