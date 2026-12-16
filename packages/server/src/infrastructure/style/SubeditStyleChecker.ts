import type { StyleChecker, StyleConfig, StyleDocument, StyleFinding, StyleReview } from '@braidhq/core'
import type { SpawnFn } from '../skill/SubprocessSkillRunner.js'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createLogger } from '@braidhq/core'
import { stringify } from 'smol-toml'

/**
 * The subedit release whose templates, stdin input, and language rules the style is written for.
 * The `vale` extra carries the semicolon and dash rules, which subedit delegates to Vale.
 */
export const SUBEDIT_REQUIREMENT = 'subedit[vale]>=0.6.1'

const DEFAULT_TIMEOUT_MS = 120_000
// How long a failed run is remembered, so a deployment that cannot fetch subedit fails each write at once rather than after a timeout.
const DEFAULT_FAILURE_PAUSE_MS = 300_000
const CACHE_LIMIT = 2_000
// The folder for a type no template names. It is not an id, so it can never be read as one.
const UNTEMPLATED = '_'
const OFF_SWITCH = 'set `BRAID_SUBEDIT=off` to run only braid\'s own checks'

const log = createLogger('server').child({ mod: 'subedit' })

/** Whether the deployment lets subedit run, which `BRAID_SUBEDIT=off` refuses. */
export function subeditEnabled(): boolean {
  return process.env.BRAID_SUBEDIT !== 'off'
}

export interface SubeditStyleCheckerOptions {
  readonly uvxBin: string
  /** Long enough for the first run, which downloads subedit and Vale. */
  readonly timeoutMs?: number
  readonly failurePauseMs?: number
  readonly spawn?: SpawnFn
  readonly now?: () => number
}

/** What one text came to under one config, its fixed form and what is left in that form. */
interface Checked {
  readonly fixedText: string
  readonly findings: readonly Omit<StyleFinding, 'key'>[]
}

/**
 * Runs subedit over a batch of descriptions, as Markdown files laid out so each binds to its type's template.
 *
 * One subprocess pair checks the whole batch, since a cold `uvx` costs more than the check itself.
 * A text already fixed under the same config and template is answered from memory,
 * which is what keeps a review pane opening a proposal from running subedit again.
 */
export class SubeditStyleChecker implements StyleChecker {
  private readonly cache = new Map<string, Checked>()
  private failure: { readonly error: Error, readonly until: number } | undefined

  constructor(private readonly options: SubeditStyleCheckerOptions) {}

  async review(config: StyleConfig, documents: readonly StyleDocument[], options: { readonly fix: boolean }): Promise<StyleReview> {
    const toml = subeditToml(config)
    const templated = new Set(config.templates.map(template => `${template.locale}/${template.nodeType}`))
    const results = new Map<string, Checked>()
    const missing: StyleDocument[] = []
    for (const document of documents) {
      // Only a fixed text is remembered, and its findings hold for a check as well as a fix, as fixing it changes nothing.
      const cached = this.cache.get(cacheKey(toml, document, document.text))
      if (cached && (options.fix || cached.fixedText === document.text))
        results.set(document.key, cached)
      else
        missing.push(document)
    }
    if (missing.length > 0) {
      for (const [key, checked] of await this.run(toml, templated, missing, options.fix)) {
        results.set(key, checked)
        if (!options.fix)
          continue
        const document = missing.find(item => item.key === key)!
        this.remember(cacheKey(toml, document, document.text), checked)
        this.remember(cacheKey(toml, document, checked.fixedText), checked)
      }
    }

    const fixed = new Map<string, string>()
    const findings: StyleFinding[] = []
    for (const document of documents) {
      const checked = results.get(document.key)
      if (!checked)
        continue
      if (options.fix && checked.fixedText !== document.text)
        fixed.set(document.key, checked.fixedText)
      findings.push(...checked.findings.map(finding => ({ ...finding, key: document.key })))
    }
    return { fixed, findings }
  }

  private remember(key: string, checked: Checked): void {
    if (this.cache.size >= CACHE_LIMIT)
      this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(key, checked)
  }

  private async run(toml: string, templated: ReadonlySet<string>, documents: readonly StyleDocument[], fix: boolean): Promise<Map<string, Checked>> {
    const now = this.options.now ?? Date.now
    if (this.failure && now() < this.failure.until)
      throw this.failure.error
    // Resolved, since macOS hands out temporary folders through a symlink and subedit reports paths resolved.
    const root = await realpath(await mkdtemp(join(tmpdir(), 'braid-style-')))
    try {
      await writeFile(join(root, 'subedit.toml'), toml, 'utf-8')
      const files = documents.map((document, index) => ({
        document,
        path: join(root, documentPath(document, index, templated)),
      }))
      for (const { document, path } of files) {
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, ensureNewline(document.text), 'utf-8')
      }

      // `fix` and `check` exit 1 while a rewrite is left, which is the ordinary outcome here.
      if (fix)
        await this.subedit(root, ['fix', '--write', 'nodes'])
      const report = await this.subedit(root, ['check', 'nodes', '--output', 'json'])
      this.failure = undefined

      const byPath = new Map<string, Omit<StyleFinding, 'key'>[]>()
      for (const file of parseJsonStream(report)) {
        byPath.set(fileURLToPath(file.uri), file.diagnostics
          .filter(diagnostic => !diagnostic.mechanical)
          .map(diagnostic => ({
            rule: diagnostic.rule,
            message: diagnostic.message,
            line: diagnostic.range.start.line + 1,
          })))
      }

      const results = new Map<string, Checked>()
      for (const { document, path } of files) {
        const written = fix ? await readFile(path, 'utf-8') : document.text
        const fixedText = document.text.endsWith('\n') ? written : written.replace(/\n$/, '')
        const findings = (byPath.get(path) ?? []).map(finding => ({ ...finding, message: plainTemplateName(finding.message, document) }))
        results.set(document.key, { fixedText, findings })
      }
      return results
    }
    catch (error) {
      const failed = error instanceof Error ? error : new Error(String(error))
      this.failure = { error: failed, until: now() + (this.options.failurePauseMs ?? DEFAULT_FAILURE_PAUSE_MS) }
      throw failed
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  /**
   * Runs one subedit command, resolving its output while it exits 0 or 1.
   *
   * What subedit printed on a failure stays in the server's log,
   * since it holds paths of this machine, and the caller is told only what to do about it.
   */
  private subedit(cwd: string, args: readonly string[]): Promise<string> {
    const spawnFn = this.options.spawn ?? ((command, spawnArgs, spawnOptions) => spawn(command, [...spawnArgs], spawnOptions))
    return new Promise((resolve, reject) => {
      const child = spawnFn(this.options.uvxBin, ['-q', '--from', SUBEDIT_REQUIREMENT, 'subedit', ...args], { cwd })
      const stdout: Buffer[] = []
      const stderr: Buffer[] = []
      child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk))
      child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk))
      const timer = setTimeout(() => child.kill(), this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      child.once('error', (error) => {
        clearTimeout(timer)
        log.warn({ err: String(error) }, 'subedit could not start')
        reject(new Error(`subedit could not start. Check that \`uvx\` runs on the server, or ${OFF_SWITCH}.`))
      })
      child.once('close', (code, signal) => {
        clearTimeout(timer)
        if (code === 0 || code === 1) {
          resolve(Buffer.concat(stdout).toString('utf-8'))
          return
        }
        const outcome = signal ? `was stopped by ${signal}` : `exited with ${code}`
        log.warn({ command: args[0], outcome, stderr: Buffer.concat(stderr).toString('utf-8').trim() }, 'subedit failed')
        reject(new Error(`subedit ${args[0]} ${outcome}, and the server log says why. If the server cannot download subedit, ${OFF_SWITCH}.`))
      })
    })
  }
}

/** The config subedit reads, with each template bound to the folder its type's documents are written in. */
export function subeditToml(config: StyleConfig): string {
  const templates: Record<string, unknown> = {}
  for (const template of config.templates) {
    templates[templateKey(template.nodeType, template.locale)] = {
      ...template.options,
      paths: [`nodes/${template.locale}/${template.nodeType}/*.md`],
      sections: template.sections,
    }
  }
  return stringify({ ...config.settings, ...(config.templates.length > 0 ? { templates } : {}) })
}

/**
 * Where a document is written, in its type's folder when a template names the type.
 *
 * A type no template names goes to a fixed folder, so a type id is never read as a path,
 * which a `../` in an unchecked id would otherwise turn into a write outside the batch's folder.
 */
function documentPath(document: StyleDocument, index: number, templated: ReadonlySet<string>): string {
  const folder = templated.has(`${document.locale}/${document.nodeType}`) ? document.nodeType : UNTEMPLATED
  return join('nodes', document.locale, folder, `${index}.md`)
}

/** The template a text was read against is part of its answer, as is the config. */
function cacheKey(toml: string, document: StyleDocument, text: string): string {
  return createHash('sha256').update(toml).update('\0').update(document.locale).update('\0').update(document.nodeType).update('\0').update(text).digest('hex')
}

/**
 * The finding's message with the template named by its node type, as a reader knows it.
 *
 * subedit names a template by its key in the config, and braid keys one per type and language,
 * so the message would otherwise say `rule-en`.
 */
function plainTemplateName(message: string, document: StyleDocument): string {
  return message.replaceAll(`The ${templateKey(document.nodeType, document.locale)} template`, `The ${document.nodeType} template`)
}

function templateKey(nodeType: string, locale: string): string {
  return `${nodeType}-${locale}`
}

function ensureNewline(text: string): string {
  return text.endsWith('\n') ? text : `${text}\n`
}

interface SubeditFileReport {
  readonly uri: string
  readonly diagnostics: readonly {
    readonly rule: string
    readonly message: string
    readonly mechanical: boolean
    readonly range: { readonly start: { readonly line: number } }
  }[]
}

/** `check --output json` prints one object per file, one after another rather than in a list. */
function parseJsonStream(text: string): SubeditFileReport[] {
  const reports: SubeditFileReport[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped)
        escaped = false
      else if (char === '\\')
        escaped = true
      else if (char === '"')
        inString = false
      continue
    }
    if (char === '"') {
      inString = true
    }
    else if (char === '{') {
      if (depth === 0)
        start = index
      depth++
    }
    else if (char === '}') {
      depth--
      if (depth === 0 && start >= 0)
        reports.push(JSON.parse(text.slice(start, index + 1)) as SubeditFileReport)
    }
  }
  return reports
}
