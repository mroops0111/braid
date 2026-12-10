import type { StyleChecker, StyleConfig, StyleDocument, StyleFinding, StyleReview } from '@braidhq/core'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { stringify } from 'smol-toml'

/**
 * The subedit release whose templates, stdin input, and language rules the style is written for.
 * The `vale` extra carries the semicolon and dash rules, which subedit delegates to Vale.
 */
export const SUBEDIT_REQUIREMENT = 'subedit[vale]>=0.6.0'

const DEFAULT_TIMEOUT_MS = 120_000
const CACHE_LIMIT = 2_000

export interface SubeditStyleCheckerOptions {
  readonly uvxBin: string
  /** Long enough for the first run, which downloads subedit and Vale. */
  readonly timeoutMs?: number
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
 * A text already checked under the same config is answered from memory,
 * which is what keeps a review pane opening a proposal from running subedit again.
 */
export class SubeditStyleChecker implements StyleChecker {
  private readonly cache = new Map<string, Checked>()

  constructor(private readonly options: SubeditStyleCheckerOptions) {}

  async review(config: StyleConfig, documents: readonly StyleDocument[], options: { readonly fix: boolean }): Promise<StyleReview> {
    const toml = subeditToml(config)
    const results = new Map<string, Checked>()
    const missing: StyleDocument[] = []
    for (const document of documents) {
      const cached = this.cache.get(cacheKey(toml, document.text))
      // Without a fix, a cached answer holds only for a text that was already fixed,
      // since its findings describe the fixed form.
      if (cached && (options.fix || cached.fixedText === document.text))
        results.set(document.key, cached)
      else
        missing.push(document)
    }
    if (missing.length > 0) {
      for (const [key, checked] of await this.run(toml, missing, options.fix)) {
        results.set(key, checked)
        const document = missing.find(item => item.key === key)!
        this.remember(cacheKey(toml, document.text), checked, options.fix)
        this.remember(cacheKey(toml, checked.fixedText), checked, true)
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

  private remember(key: string, checked: Checked, holds: boolean): void {
    if (!holds)
      return
    if (this.cache.size >= CACHE_LIMIT)
      this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(key, checked)
  }

  private async run(toml: string, documents: readonly StyleDocument[], fix: boolean): Promise<Map<string, Checked>> {
    // Resolved, since macOS hands out temporary folders through a symlink and subedit reports paths resolved.
    const root = await realpath(await mkdtemp(join(tmpdir(), 'braid-style-')))
    try {
      await writeFile(join(root, 'subedit.toml'), toml, 'utf-8')
      const files = documents.map((document, index) => ({
        document,
        path: join(root, documentPath(document, index)),
      }))
      for (const { document, path } of files) {
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, ensureNewline(document.text), 'utf-8')
      }

      // `fix` and `check` exit 1 while a rewrite is left, which is the ordinary outcome here.
      if (fix)
        await this.subedit(root, ['fix', '--write', 'nodes'])
      const report = await this.subedit(root, ['check', 'nodes', '--output', 'json'])

      const byPath = new Map<string, Omit<StyleFinding, 'key'>[]>()
      for (const file of parseJsonStream(report)) {
        const path = decodeURIComponent(new URL(file.uri).pathname)
        byPath.set(path, file.diagnostics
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
        const findings = (byPath.get(path) ?? []).map(finding => ({
          ...finding,
          message: finding.message.replace(/The \S+ template/g, `The ${document.nodeType} template`),
        }))
        results.set(document.key, { fixedText, findings })
      }
      return results
    }
    finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  private subedit(cwd: string, args: readonly string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.options.uvxBin, ['-q', '--from', SUBEDIT_REQUIREMENT, 'subedit', ...args], { cwd })
      const stdout: Buffer[] = []
      const stderr: Buffer[] = []
      child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
      child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
      const timer = setTimeout(() => child.kill(), this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('close', (code, signal) => {
        clearTimeout(timer)
        if (code === 0 || code === 1)
          resolve(Buffer.concat(stdout).toString('utf-8'))
        else
          reject(new Error(`subedit ${args[0]} ${signal ? `was stopped by ${signal}` : `exited with ${code}`}: ${Buffer.concat(stderr).toString('utf-8').trim().slice(0, 500)}`))
      })
    })
  }
}

/** The config subedit reads, with each template bound to the folder its type's documents are written in. */
export function subeditToml(config: StyleConfig): string {
  const templates: Record<string, unknown> = {}
  for (const template of config.templates) {
    templates[`${template.nodeType}-${template.locale}`] = {
      ...template.options,
      paths: [`nodes/${template.locale}/${template.nodeType}/*.md`],
      sections: template.sections,
    }
  }
  return stringify({ ...config.settings, ...(config.templates.length > 0 ? { templates } : {}) })
}

function documentPath(document: StyleDocument, index: number): string {
  return join('nodes', document.locale, document.nodeType, `${index}.md`)
}

function cacheKey(toml: string, text: string): string {
  return createHash('sha256').update(toml).update('\0').update(text).digest('hex')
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
