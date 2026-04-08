import type { SoulDocument } from '@soulid/core'
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'

export interface GeminiAdapterOptions {
  projectPath?: string
  namespace?: string
  overrides?: Partial<SoulDocument>
}

export interface GeminiWorkspace {
  /** ~/.gemini/GEMINI.md — user-level instructions */
  userGeminiMd?: string
  /** <project>/GEMINI.md — project-level */
  projectGeminiMd?: string
  /** <project>/.gemini/settings.json — tool config */
  settingsJson?: Record<string, unknown>
}

export function readWorkspace(opts: GeminiAdapterOptions = {}): GeminiWorkspace {
  const cwd  = opts.projectPath ?? process.cwd()
  const home = homedir()
  const r = (p: string) => existsSync(p) ? readFileSync(p, 'utf8') : undefined

  let settings: Record<string, unknown> | undefined
  const settingsPath = join(cwd, '.gemini', 'settings.json')
  if (existsSync(settingsPath)) {
    try { settings = JSON.parse(readFileSync(settingsPath, 'utf8')) } catch {}
  }

  return {
    userGeminiMd:    r(join(home, '.gemini', 'GEMINI.md')),
    projectGeminiMd: r(join(cwd, 'GEMINI.md')),
    settingsJson:    settings,
  }
}

function slugify(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function extractBullets(text: string): string[] {
  return [...text.matchAll(/^\s*[-*]\s+(.+)/gm)]
    .map(m => m[1].replace(/\*\*/g, '').trim()).filter(Boolean)
}

function firstSentence(md: string): string {
  return md.replace(/^#.*$/mg, '').replace(/\n+/g, ' ')
    .match(/[A-Z][^.!?]{10,}[.!?]/)?.[0]?.trim() ?? ''
}

const CAP_KEYWORDS: Record<string, string[]> = {
  web_search:   ['google search', 'web search', 'grounding', 'search'],
  code:         ['bash', 'shell', 'exec', 'run command'],
  github:       ['github', 'pull request', 'git'],
  memory:       ['memory', 'remember', 'recall'],
  multimodal:   ['image', 'vision', 'video', 'audio', 'multimodal'],
  google_cloud: ['gcp', 'google cloud', 'bigquery', 'vertex'],
  typescript:   ['typescript', 'tsconfig', '.ts'],
  python:       ['python', 'pip', '.py'],
  testing:      ['test', 'jest', 'pytest'],
}

function inferCapabilities(ws: GeminiWorkspace): string[] {
  const text = [
    ws.userGeminiMd,
    ws.projectGeminiMd,
    JSON.stringify(ws.settingsJson ?? {}),
  ].join('\n').toLowerCase()
  return Object.entries(CAP_KEYWORDS)
    .filter(([, kws]) => kws.some(k => text.includes(k)))
    .map(([cap]) => cap)
}

export function fromWorkspace(opts: GeminiAdapterOptions = {}): Partial<SoulDocument> {
  const ns = opts.namespace ?? 'soulid'
  const ws = readWorkspace(opts)
  const primary = ws.projectGeminiMd ?? ws.userGeminiMd ?? ''

  const h1  = primary.match(/^#\s+(.+)/m)?.[1]?.trim()
  const name = h1 ?? 'gemini-agent'
  const purpose = firstSentence(primary) || `${name} — Gemini CLI agent`

  const valSection = primary.match(/## (?:Values?|Principles?|Guidelines?)[^\n]*\n([\s\S]*?)(?=\n##|$)/i)?.[1] ?? ''
  const values = extractBullets(valSection)
    .map(v => slugify(v.split('.')[0].split(' ').slice(0, 3).join(' '))).filter(Boolean)

  // Infer model from settings
  const model = (ws.settingsJson?.model as string) ?? 'gemini-2.5-pro'

  return {
    soul_id:   `${ns}:${slugify(name)}:v1:001` as any,
    name,
    archetype: 'assistant',
    purpose,
    values: values.length ? values : ['helpfulness', 'accuracy', 'safety'],
    capabilities: inferCapabilities(ws),
    memory: {
      type: 'ephemeral',
      strategy: 'session-only',
      note: 'Gemini CLI context is session-scoped; no native persistence',
    } as any,
    lineage: {
      origin: `${ns}:${slugify(name)}:v1`,
      created_at: new Date().toISOString().split('T')[0],
      source: opts.projectPath ?? process.cwd(),
    } as any,
    runtime_hints: {
      preferred_runtime: 'gemini-cli',
      soul_file: 'GEMINI.md',
      identity_file: 'GEMINI.md',
      memory_strategy: 'session-only',
      capabilities_source: 'GEMINI.md',
      model,
      file_cascade: ['~/.gemini/GEMINI.md', '<project>/GEMINI.md'],
      settings_file: '.gemini/settings.json',
      lifecycle_hooks: {
        on_session_start: 'load ~/.gemini/GEMINI.md then <project>/GEMINI.md',
        on_session_end:   'no persistence — session ephemeral',
        on_migration:     'export soul.json via soulid CLI',
      },
    } as any,
    ...opts.overrides,
  }
}

export function toWorkspace(doc: Partial<SoulDocument>, opts: GeminiAdapterOptions = {}): void {
  const base = opts.projectPath ?? process.cwd()
  const path = join(base, 'GEMINI.md')
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const stripped = existing.replace(/<!-- soul:start -->[\s\S]*?<!-- soul:end -->\n*/m, '').trimStart()
  const block = [
    '<!-- soul:start -->',
    `<!-- soul_id: ${doc.soul_id ?? ''} -->`,
    `<!-- adapter: gemini-cli | soulid.io -->`,
    '',
    `## Identity`,
    `- **Name:** ${doc.name ?? ''}`,
    `- **Soul ID:** \`${doc.soul_id ?? ''}\``,
    `- **Purpose:** ${doc.purpose ?? ''}`,
    '',
    '<!-- soul:end -->',
    '',
  ].join('\n')
  writeFileSync(path, block + stripped)
}

export { type SoulDocument } from '@soulid/core'
