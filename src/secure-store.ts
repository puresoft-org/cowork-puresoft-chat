import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { JsonValue } from 'orca'
import { DEFAULT_SERVER_URL } from './types.ts'

const execFileAsync = promisify(execFile)

export type AclHardener = (targetPath: string, isDirectory: boolean) => Promise<void>

export interface SecretCipher {
  readonly format: string
  protect(plaintextUtf8: string): Promise<string>
  unprotect(ciphertextBase64: string): Promise<string>
}

const DPAPI_FORMAT = 'dpapi-v1'
const DPAPI_ENTROPY = 'puresoft-chat-cowork:dpapi:v1'

const PS_DPAPI_PROTECT = Buffer.from([
  'Add-Type -AssemblyName System.Security',
  '$ms = New-Object System.IO.MemoryStream',
  '[Console]::OpenStandardInput().CopyTo($ms)',
  `$entropy = [System.Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
  '$enc = [System.Security.Cryptography.ProtectedData]::Protect($ms.ToArray(), $entropy, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($enc))',
].join('\n'), 'utf16le').toString('base64')

const PS_DPAPI_UNPROTECT = Buffer.from([
  'Add-Type -AssemblyName System.Security',
  '$sr = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::ASCII)',
  '$b64 = $sr.ReadToEnd().Trim()',
  '$bytes = [Convert]::FromBase64String($b64)',
  `$entropy = [System.Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
  '$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $entropy, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($dec))',
].join('\n'), 'utf16le').toString('base64')

function runPowerShellHidden(encodedCommand: string, stdinData: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      encodedCommand,
    ], {
      windowsHide: true,
      timeout: 20_000,
      maxBuffer: 8 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`DPAPI command failed: ${stderr?.trim() || error.message}`))
        return
      }
      resolve(stdout.trim())
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(stdinData)
  })
}

export function createWindowsDpapiCipher(): SecretCipher {
  return {
    format: DPAPI_FORMAT,
    async protect(plaintextUtf8: string): Promise<string> {
      const encoded = await runPowerShellHidden(PS_DPAPI_PROTECT, Buffer.from(plaintextUtf8, 'utf8'))
      if (!encoded) throw new Error('DPAPI protect returned empty payload')
      return encoded
    },
    async unprotect(ciphertextBase64: string): Promise<string> {
      const b64Plain = await runPowerShellHidden(PS_DPAPI_UNPROTECT, Buffer.from(ciphertextBase64.trim(), 'ascii'))
      return Buffer.from(b64Plain, 'base64').toString('utf8')
    },
  }
}

let cachedWindowsSid: Promise<string> | undefined

export async function getCurrentWindowsUserSid(): Promise<string> {
  if (!cachedWindowsSid) {
    cachedWindowsSid = execFileAsync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {
      windowsHide: true,
      timeout: 10_000,
    }).then(({ stdout }) => {
      const match = stdout.match(/S-1-[0-9-]+/)
      if (!match) throw new Error('Unable to resolve current Windows user SID')
      return match[0]
    })
  }
  return cachedWindowsSid
}

export async function hardenWindowsAcl(targetPath: string, isDirectory: boolean): Promise<void> {
  const sid = await getCurrentWindowsUserSid()
  const grant = isDirectory ? '(OI)(CI)(F)' : '(F)'
  await execFileAsync('icacls.exe', [
    targetPath,
    '/inheritance:r',
    '/grant:r',
    `*S-1-5-18:${grant}`,
    `*${sid}:${grant}`,
  ], {
    windowsHide: true,
    timeout: 10_000,
  })
}

export async function hardenPathPermissions(
  targetPath: string,
  isDirectory: boolean,
  platform: NodeJS.Platform = process.platform,
  windowsHardener: AclHardener = hardenWindowsAcl,
): Promise<void> {
  if (platform === 'win32') {
    await windowsHardener(targetPath, isDirectory)
    return
  }
  await chmod(targetPath, isDirectory ? 0o700 : 0o600)
}

export async function atomicWriteJson(
  filePath: string,
  value: unknown,
  secure: boolean,
  hardener: AclHardener = (target, isDir) => hardenPathPermissions(target, isDir),
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 })
  const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  const content = JSON.stringify(value, null, 2) + '\n'
  try {
    await writeFile(tempPath, content, { encoding: 'utf8', mode: secure ? 0o600 : 0o644 })
    if (secure) await hardener(tempPath, false)
    await rename(tempPath, filePath)
    if (secure) await hardener(filePath, false)
  } catch (error) {
    await unlink(tempPath).catch(() => {})
    throw error
  }
}

async function readJsonObject(filePath: string): Promise<Record<string, unknown>> {
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Missing or malformed file starts clean.
  }
  return {}
}

function extractStringEntries(record: Record<string, unknown>): Record<string, string> {
  const entries: Record<string, string> = {}
  for (const [key, value] of Object.entries(record)) {
    if (key === '__format' || key === 'payload') continue
    if (typeof value === 'string') entries[key] = value
  }
  return entries
}

export interface SecureDataStoreOptions {
  dataDir: string
  defaultServerUrl?: string
  hardenAcl?: AclHardener
  cipher?: SecretCipher | false
  platform?: NodeJS.Platform
  log?: (message: string) => void
}

export class SecureDataStore {
  private readonly secretsPath: string
  private readonly storagePath: string
  private readonly settingsPath: string
  private readonly platform: NodeJS.Platform
  private readonly hardener: AclHardener
  private readonly cipher?: SecretCipher
  private readonly defaultServerUrl: string
  private readonly log: (message: string) => void
  private readonly settingsListeners = new Set<(event: { key: string }) => void>()
  private dirHardened = false
  private secretsQueue = Promise.resolve()
  private storageQueue = Promise.resolve()
  private secretsCache?: { mtimeMs: number; size: number; entries: Record<string, string> }

  constructor(options: SecureDataStoreOptions) {
    const platform = options.platform ?? process.platform
    this.platform = platform
    this.secretsPath = join(options.dataDir, 'secrets.json')
    this.storagePath = join(options.dataDir, 'storage.json')
    this.settingsPath = join(options.dataDir, 'settings.json')
    this.defaultServerUrl = options.defaultServerUrl || DEFAULT_SERVER_URL
    this.log = options.log ?? (() => {})
    this.hardener = options.hardenAcl ?? ((target, isDir) => hardenPathPermissions(target, isDir, platform))
    if (options.cipher === false) {
      this.cipher = undefined
    } else if (options.cipher) {
      this.cipher = options.cipher
    } else if (platform === 'win32') {
      this.cipher = createWindowsDpapiCipher()
    }
    this.dataDir = options.dataDir
  }

  readonly dataDir: string

  get encryptionFormat(): string | null {
    return this.cipher?.format ?? null
  }

  private async ensureHardenedDir(): Promise<void> {
    if (this.dirHardened) return
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    try {
      await this.hardener(this.dataDir, true)
    } catch (error) {
      this.log('warn: failed to harden data directory ACL: ' + String(error))
    }
    this.dirHardened = true
  }

  private async writeSecretsMap(entries: Record<string, string>): Promise<void> {
    await this.ensureHardenedDir()
    if (this.cipher) {
      const payload = await this.cipher.protect(JSON.stringify(entries))
      await atomicWriteJson(this.secretsPath, {
        __format: this.cipher.format,
        payload,
      }, true, this.hardener)
    } else {
      await atomicWriteJson(this.secretsPath, entries, true, this.hardener)
    }
    try {
      const info = await stat(this.secretsPath)
      this.secretsCache = { mtimeMs: info.mtimeMs, size: info.size, entries: { ...entries } }
    } catch {
      this.secretsCache = undefined
    }
  }

  private async readSecretsMap(allowMigrate: boolean): Promise<Record<string, string>> {
    let info
    try {
      info = await lstat(this.secretsPath)
    } catch {
      this.secretsCache = undefined
      return {}
    }

    if (!info.isFile()) throw new Error('Expected a regular secrets file')
    // chmod does not change mtime or size, so check permissions even on cache hits.
    if (allowMigrate && this.platform !== 'win32' && (info.mode & 0o177) !== 0) {
      await this.hardener(this.secretsPath, false)
    }

    if (this.secretsCache && this.secretsCache.mtimeMs === info.mtimeMs && this.secretsCache.size === info.size) {
      return { ...this.secretsCache.entries }
    }

    const parsed = await readJsonObject(this.secretsPath)
    if (parsed.__format === DPAPI_FORMAT && typeof parsed.payload === 'string') {
      if (!this.cipher) {
        this.log('warn: secrets.json is DPAPI-encrypted but cipher is unavailable')
        return {}
      }
      try {
        const plain = await this.cipher.unprotect(parsed.payload)
        const decoded = JSON.parse(plain)
        const entries = (decoded && typeof decoded === 'object' && !Array.isArray(decoded))
          ? extractStringEntries(decoded as Record<string, unknown>)
          : {}
        this.secretsCache = { mtimeMs: info.mtimeMs, size: info.size, entries: { ...entries } }
        return entries
      } catch (error) {
        this.log('warn: failed to decrypt DPAPI secrets.json: ' + String(error))
        return {}
      }
    }

    // Legacy Phase 1 plaintext format: read transparently and seamlessly upgrade to DPAPI on Windows.
    const legacyEntries = extractStringEntries(parsed)
    if (allowMigrate && this.cipher && Object.keys(legacyEntries).length > 0) {
      try {
        await this.writeSecretsMap(legacyEntries)
        this.log('migrated legacy plaintext secrets.json to ' + this.cipher.format)
      } catch (error) {
        this.log('warn: failed to migrate legacy secrets.json to DPAPI: ' + String(error))
        this.secretsCache = { mtimeMs: info.mtimeMs, size: info.size, entries: { ...legacyEntries } }
      }
      return { ...legacyEntries }
    }

    this.secretsCache = { mtimeMs: info.mtimeMs, size: info.size, entries: { ...legacyEntries } }
    return legacyEntries
  }

  readonly secrets = {
    get: async (key: string): Promise<string | undefined> => {
      const task = this.secretsQueue.then(async () => {
        const entries = await this.readSecretsMap(true)
        return entries[key]
      })
      this.secretsQueue = task.then(() => {}, () => {})
      return task
    },
    set: async (key: string, value: string): Promise<void> => {
      const task = this.secretsQueue.then(async () => {
        const entries = await this.readSecretsMap(false)
        entries[key] = value
        await this.writeSecretsMap(entries)
      })
      this.secretsQueue = task.catch(() => {})
      return task
    },
    delete: async (key: string): Promise<void> => {
      const task = this.secretsQueue.then(async () => {
        const entries = await this.readSecretsMap(false)
        if (!(key in entries)) return
        delete entries[key]
        await this.writeSecretsMap(entries)
      })
      this.secretsQueue = task.catch(() => {})
      return task
    },
  }

  readonly storage = {
    get: async (key: string): Promise<JsonValue | undefined> => {
      await this.storageQueue
      const data = await readJsonObject(this.storagePath)
      return key in data ? (data[key] as JsonValue) : undefined
    },
    set: async (key: string, value: JsonValue): Promise<void> => {
      const task = this.storageQueue.then(async () => {
        await this.ensureHardenedDir()
        const data = await readJsonObject(this.storagePath)
        data[key] = value
        await atomicWriteJson(this.storagePath, data, false, this.hardener)
      })
      this.storageQueue = task.catch(() => {})
      return task
    },
    delete: async (key: string): Promise<void> => {
      const task = this.storageQueue.then(async () => {
        await this.ensureHardenedDir()
        const data = await readJsonObject(this.storagePath)
        if (!(key in data)) return
        delete data[key]
        await atomicWriteJson(this.storagePath, data, false, this.hardener)
      })
      this.storageQueue = task.catch(() => {})
      return task
    },
  }

  readonly settings = {
    get: async (key: string): Promise<JsonValue | undefined> => {
      const data = await readJsonObject(this.settingsPath)
      if (key in data) return data[key] as JsonValue
      if (key === 'serverUrl') return this.defaultServerUrl
      return undefined
    },
    set: async (key: string, value: JsonValue): Promise<void> => {
      await this.ensureHardenedDir()
      const data = await readJsonObject(this.settingsPath)
      data[key] = value
      await atomicWriteJson(this.settingsPath, data, false, this.hardener)
      for (const listener of this.settingsListeners) listener({ key })
    },
    onDidChange: (listener: (event: { key: string }) => void): (() => void) => {
      this.settingsListeners.add(listener)
      return () => { this.settingsListeners.delete(listener) }
    },
  }
}
