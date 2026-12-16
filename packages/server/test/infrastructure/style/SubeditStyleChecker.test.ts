import type { NodeTypeDescriptor, StyleDocument } from '@braidhq/core'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { composeStyleConfig } from '@braidhq/core'
import { NodeTypeId } from '@braidhq/schema'
import { parse } from 'smol-toml'
import { describe, expect, it } from 'vitest'
import { SubeditStyleChecker, subeditToml } from '../../../src/infrastructure/style/SubeditStyleChecker.js'

const rule: NodeTypeDescriptor = {
  id: NodeTypeId.parse('rule'),
  label: 'Rule',
  descriptionTemplate: {
    sections: [
      { title: { 'en': 'Rationale', 'zh-Hant': '業務原因' }, hint: 'Why the business cares.' },
      { title: 'Notes', hint: 'Anything else.', optional: true },
    ],
  },
}

describe('subeditToml', () => {
  it('binds each template to the folder its type and language are written in', () => {
    const toml = parse(subeditToml(composeStyleConfig([rule]))) as { templates: Record<string, { paths: string[], sections: { title: string }[] }> }

    expect(Object.keys(toml.templates)).toEqual(['rule-en', 'rule-zh-Hant'])
    expect(toml.templates['rule-zh-Hant']).toMatchObject({ paths: ['nodes/zh-Hant/rule/*.md'], sections: [{ title: '業務原因' }, { title: 'Notes' }] })
  })
})

/** What a fake subedit does with one command, given the batch's folder. */
type Answer = { code: number, stdout?: string, stderr?: string } | 'hang'

/** A spawn that answers each subedit command from `answer`, recording the commands and the files each batch held. */
function fakeSubedit(answer: (command: string, cwd: string) => Answer | Promise<Answer>) {
  const calls: { command: string, files: string[] }[] = []
  const spawn = (_bin: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
    const cwd = options.cwd as string
    const command = args[4]!
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => {
      child.emit('close', null, 'SIGTERM')
      return true
    } })
    void (async () => {
      calls.push({ command, files: (await listFiles(cwd)).map(file => relative(cwd, file)).sort() })
      const answered = await answer(command, cwd)
      if (answered === 'hang')
        return
      if (answered.stdout)
        child.stdout.emit('data', Buffer.from(answered.stdout))
      if (answered.stderr)
        child.stderr.emit('data', Buffer.from(answered.stderr))
      child.emit('close', answered.code, null)
    })()
    return child as unknown as ChildProcess
  }
  return { spawn, calls }
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true })
  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
}

/** A `check --output json` report of one finding on every Markdown file, printed one object after another. */
async function everyFileFinds(cwd: string): Promise<string> {
  const files = (await listFiles(join(cwd, 'nodes'))).sort()
  return files.map(file => JSON.stringify({
    uri: pathToFileURL(file).href,
    diagnostics: [
      { rule: 'missing-section', message: 'The rule-en template lists Rationale.', mechanical: false, range: { start: { line: 0 } } },
      { rule: 'autocorrect.Spacing', message: 'Spacing.', mechanical: true, range: { start: { line: 0 } } },
    ],
  }, null, 2)).join('\n')
}

describe('SubeditStyleChecker', () => {
  const config = composeStyleConfig([rule])
  const document = (key: string, text: string, nodeType = rule.id): StyleDocument => ({ key, nodeType, locale: 'en', text })

  it('reads each file\'s findings from a stream of reports, keeping only those that need a rewrite', async () => {
    const { spawn } = fakeSubedit(async (command, cwd) => command === 'check' ? { code: 1, stdout: await everyFileFinds(cwd) } : { code: 0 })
    const checker = new SubeditStyleChecker({ uvxBin: 'uvx', spawn })

    const review = await checker.review(config, [document('a', 'One.'), document('b', 'Two.')], { fix: false })

    expect(review.findings).toEqual([
      { key: 'a', rule: 'missing-section', message: 'The rule template lists Rationale.', line: 1 },
      { key: 'b', rule: 'missing-section', message: 'The rule template lists Rationale.', line: 1 },
    ])
  })

  it('writes a type no template names to a fixed folder, so a type is never read as a path', async () => {
    const { spawn, calls } = fakeSubedit(() => ({ code: 0, stdout: '' }))
    const checker = new SubeditStyleChecker({ uvxBin: 'uvx', spawn })

    await checker.review(config, [document('a', 'One.', NodeTypeId.parse('../../escaped')), document('b', 'Two.')], { fix: false })

    expect(calls[0]!.files).toEqual([join('nodes', '_untemplated', '0.md'), join('nodes', 'en', 'rule', '1.md'), 'subedit.toml'])
  })

  it('never lets a check stand in for a fix, and answers a fixed text from memory', async () => {
    const { spawn, calls } = fakeSubedit(async (command, cwd) => {
      if (command === 'fix') {
        for (const file of await listFiles(join(cwd, 'nodes')))
          await writeFile(file, (await readFile(file, 'utf-8')).replace('MCP協定', 'MCP 協定'))
      }
      return { code: 0, stdout: '' }
    })
    const checker = new SubeditStyleChecker({ uvxBin: 'uvx', spawn })
    const text = '使用MCP協定。'

    await checker.review(config, [document('a', text)], { fix: false })
    const fixed = await checker.review(config, [document('a', text)], { fix: true })
    const again = await checker.review(config, [document('a', '使用MCP 協定。')], { fix: false })
    const checkedAgain = await checker.review(config, [document('b', 'Plain.')], { fix: false })
    await checker.review(config, [document('b', 'Plain.')], { fix: false })
    const otherType = await checker.review(composeStyleConfig([rule]), [document('a', '使用MCP 協定。', NodeTypeId.parse('event'))], { fix: false })

    expect(fixed.fixed.get('a')).toBe('使用MCP 協定。')
    expect(again.findings).toEqual([])
    expect(checkedAgain.findings).toEqual([])
    expect(otherType.findings).toEqual([])
    // The second check of the plain text is answered from memory, and the other type is read afresh.
    expect(calls.map(call => call.command)).toEqual(['check', 'fix', 'check', 'check', 'check'])
  })

  it('says what subedit printed, without the batch\'s path, and pauses only the config that failed', async () => {
    let now = 0
    let broken = true
    const { spawn, calls } = fakeSubedit((_command, cwd) => broken
      ? { code: 2, stderr: `unknown rule not-a-rule in ${cwd}/subedit.toml` }
      : { code: 0, stdout: '' })
    const checker = new SubeditStyleChecker({ uvxBin: 'uvx', spawn, now: () => now, failurePauseMs: 1_000 })
    const other = composeStyleConfig([rule], { rules: { 'subedit.Semicolon': 'off' } })

    const failure = await checker.review(config, [document('a', 'One.')], { fix: false }).catch((error: Error) => error)
    await expect(checker.review(config, [document('b', 'Two.')], { fix: false })).rejects.toBe(failure)
    broken = false
    await expect(checker.review(other, [document('c', 'Three.')], { fix: false })).resolves.toEqual({ fixed: new Map(), findings: [] })
    now = 1_000
    await expect(checker.review(config, [document('d', 'Four.')], { fix: false })).resolves.toEqual({ fixed: new Map(), findings: [] })

    expect(String(failure)).toContain('exited with 2')
    expect(String(failure)).toContain('unknown rule not-a-rule in <batch>/subedit.toml')
    expect(String(failure)).toContain('BRAID_SUBEDIT=off')
    expect(calls).toHaveLength(3)
  })

  it('stops a subedit that never answers', async () => {
    const { spawn } = fakeSubedit(() => 'hang')
    const checker = new SubeditStyleChecker({ uvxBin: 'uvx', spawn, timeoutMs: 10 })

    await expect(checker.review(config, [document('a', 'One.')], { fix: false })).rejects.toThrow('was stopped by SIGTERM')
  })
})

const hasUvx = spawnSync('uvx', ['--version']).status === 0

describe.skipIf(!hasUvx)('SubeditStyleChecker against subedit', () => {
  const checker = new SubeditStyleChecker({ uvxBin: 'uvx' })
  const config = composeStyleConfig([rule])
  const documents = [
    { key: 'a', nodeType: rule.id, locale: 'zh-Hant' as const, text: '金額必須大於零，使用MCP協定（測試）。\n\n## 業務原因\n\n避免負數退款。' },
    { key: 'b', nodeType: rule.id, locale: 'en' as const, text: 'Amount must be positive.\n\n## Surfacing\n\nShown as an error.' },
  ]

  it('applies the mechanical fixes and reports only what needs a rewrite', async () => {
    const review = await checker.review(config, documents, { fix: true })

    expect(review.fixed.get('a')).toBe('金額必須大於零，使用 MCP 協定 (測試)。\n\n## 業務原因\n\n避免負數退款。')
    expect(review.fixed.has('b')).toBe(false)
    expect(review.findings.map(finding => [finding.key, finding.rule, finding.line])).toEqual(expect.arrayContaining([
      ['b', 'unexpected-section', 3],
      ['b', 'missing-section', expect.any(Number)],
    ]))
    expect(review.findings.find(finding => finding.rule === 'unexpected-section')!.message).toContain('The rule template')
    expect(review.findings.some(finding => finding.key === 'a')).toBe(false)
  }, 180_000)
})
