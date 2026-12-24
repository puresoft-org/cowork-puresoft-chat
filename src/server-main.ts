import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { BrokerIpcClient, DirectChatBackend, LocalChatBroker } from './broker.ts'
import { McpChatServer, serializeJsonRpcLine, type WorkspaceContext } from './mcp-server.ts'
import { SecureDataStore } from './secure-store.ts'
import { DEFAULT_SERVER_URL, EXTENSION_VERSION, type BuildIdentity } from './types.ts'

declare const __PURESOFT_BUILD_HASH__: string | undefined
declare const __PURESOFT_BUILD_TIME__: number | undefined

const execFileAsync = promisify(execFile)

export interface CliArgs {
  broker: boolean
  direct: boolean
  dataDir: string
  workspace?: string
  serverUrl: string
  idleTimeoutMs?: number
}

function isUnexpandedTemplate(value: string | undefined): boolean {
  return !value || !value.trim() || /\$\{[^}]+\}/.test(value)
}

export function parseCliArgs(argv: string[]): CliArgs {
  let broker = false
  let direct = process.env.PURESOFT_DIRECT_MODE === '1'
  let dataDir = ''
  let workspace = ''
  let serverUrl = process.env.PURESOFT_SERVER_URL?.trim() || DEFAULT_SERVER_URL
  let idleTimeoutMs: number | undefined

  const envIdle = Number(process.env.PURESOFT_BROKER_IDLE_MS)
  if (Number.isFinite(envIdle) && envIdle > 0) idleTimeoutMs = envIdle

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--broker') broker = true
    else if (arg === '--direct') direct = true
    else if (arg === '--data-dir' && argv[i + 1]) dataDir = argv[++i]
    else if (arg.startsWith('--data-dir=')) dataDir = arg.slice('--data-dir='.length)
    else if (arg === '--workspace' && argv[i + 1]) workspace = argv[++i]
    else if (arg.startsWith('--workspace=')) workspace = arg.slice('--workspace='.length)
    else if (arg === '--server-url' && argv[i + 1]) serverUrl = argv[++i]
    else if (arg.startsWith('--server-url=')) serverUrl = arg.slice('--server-url='.length)
    else if (arg === '--idle-timeout-ms' && argv[i + 1]) {
      const n = Number(argv[++i])
      if (Number.isFinite(n) && n > 0) idleTimeoutMs = n
    } else if (arg.startsWith('--idle-timeout-ms=')) {
      const n = Number(arg.slice('--idle-timeout-ms='.length))
      if (Number.isFinite(n) && n > 0) idleTimeoutMs = n
    }
  }

  const resolvedDataDir = isUnexpandedTemplate(dataDir)
    ? join(homedir(), '.codely-cli', 'plugin-data', 'puresoft-chat')
    : resolve(dataDir)
  const resolvedWorkspace = isUnexpandedTemplate(workspace) ? undefined : resolve(workspace)

  return {
    broker,
    direct,
    dataDir: resolvedDataDir,
    workspace: resolvedWorkspace,
    serverUrl,
    idleTimeoutMs,
  }
}

export function resolveBuildIdentity(): BuildIdentity {
  const injectedHash = typeof __PURESOFT_BUILD_HASH__ === 'string' && __PURESOFT_BUILD_HASH__.trim()
    ? __PURESOFT_BUILD_HASH__.trim()
    : 'dev'
  const injectedTime = typeof __PURESOFT_BUILD_TIME__ === 'number' && Number.isFinite(__PURESOFT_BUILD_TIME__)
    ? __PURESOFT_BUILD_TIME__
    : 0

  const envVersion = process.env.PURESOFT_BROKER_BUILD_VERSION?.trim()
  const envHash = process.env.PURESOFT_BROKER_BUILD_HASH?.trim()
  const envTime = process.env.PURESOFT_BROKER_BUILD_TIME ? Number(process.env.PURESOFT_BROKER_BUILD_TIME) : NaN

  return {
    buildVersion: envVersion || EXTENSION_VERSION,
    buildHash: envHash || injectedHash,
    buildTime: Number.isFinite(envTime) ? envTime : injectedTime,
  }
}

async function readWorkspaceContext(workspacePath?: string): Promise<WorkspaceContext | null> {
  if (!workspacePath || !existsSync(workspacePath)) return null
  const displayName = basename(workspacePath)
  let branch: string | undefined
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: workspacePath,
      timeout: 2000,
      windowsHide: true,
    })
    const trimmed = stdout.trim()
    if (trimmed && trimmed !== 'HEAD') branch = trimmed
  } catch {
    // Non-git workspace is fine.
  }
  return { displayName, branch }
}

function logStderr(message: string): void {
  process.stderr.write(`[puresoft-chat-cowork] ${message}\n`)
}

async function runBrokerDaemon(args: CliArgs, buildIdentity: BuildIdentity): Promise<void> {
  const store = new SecureDataStore({
    dataDir: args.dataDir,
    defaultServerUrl: args.serverUrl,
    log: logStderr,
  })

  let exiting = false
  const broker = new LocalChatBroker({
    store,
    buildIdentity,
    idleSignedOutMs: args.idleTimeoutMs,
    idleSignedInMs: args.idleTimeoutMs,
    log: logStderr,
    onShutdown: () => {
      if (exiting) return
      exiting = true
      process.exit(0)
    },
  })

  try {
    await broker.start()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    if (code === 'EADDRINUSE') {
      // Another broker instance won the startup race.
      process.exit(0)
    }
    throw error
  }

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      if (exiting) return
      exiting = true
      void broker.close('signal').finally(() => process.exit(0))
    })
  }
}

async function runStdioProxy(args: CliArgs, buildIdentity: BuildIdentity): Promise<void> {
  const scriptPath = fileURLToPath(import.meta.url)
  const bundleDir = dirname(scriptPath)
  const htmlPath = join(bundleDir, 'app.html')

  let cachedHtml: string | undefined
  const loadAppHtml = async () => {
    if (cachedHtml === undefined) {
      cachedHtml = await readFile(htmlPath, 'utf8')
    }
    return cachedHtml
  }

  const writeMessage = (payload: Parameters<typeof serializeJsonRpcLine>[0]) => {
    process.stdout.write(serializeJsonRpcLine(payload))
  }

  const brokerExecArgv = scriptPath.endsWith('.ts')
    ? process.execArgv.filter(arg => arg.includes('transform-types') || arg.includes('disable-warning'))
    : []

  const backend = args.direct
    ? new DirectChatBackend({
        store: new SecureDataStore({
          dataDir: args.dataDir,
          defaultServerUrl: args.serverUrl,
          log: logStderr,
        }),
        buildIdentity,
        readWorkspaceContext: () => readWorkspaceContext(args.workspace),
        log: logStderr,
      })
    : new BrokerIpcClient({
        dataDir: args.dataDir,
        serverUrl: args.serverUrl,
        buildIdentity,
        brokerScriptPath: scriptPath,
        brokerExecArgv,
        brokerExtraArgs: args.idleTimeoutMs ? ['--idle-timeout-ms', String(args.idleTimeoutMs)] : [],
        log: logStderr,
      })

  const server = new McpChatServer({
    backend,
    loadAppHtml,
    sendNotification: writeMessage,
    readWorkspaceContext: () => readWorkspaceContext(args.workspace),
    log: logStderr,
  })

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  let pending = 0
  let stdinClosed = false
  let exiting = false

  const maybeExit = async () => {
    if (exiting || !stdinClosed || pending > 0) return
    exiting = true
    await server.close().catch(() => {})
    // A resources/read response can exceed the pipe buffer. Drain it before exit.
    process.stdout.write('', () => process.exit(0))
  }

  rl.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      writeMessage({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      })
      return
    }
    pending++
    void server.handleMessage(parsed)
      .then(response => {
        if (response) writeMessage(response)
      })
      .catch(error => {
        logStderr('unhandled request error: ' + String(error))
      })
      .finally(() => {
        pending--
        void maybeExit()
      })
  })

  rl.on('close', () => {
    stdinClosed = true
    void maybeExit()
  })

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      if (exiting) return
      exiting = true
      void server.close().finally(() => process.exit(0))
    })
  }
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2))
  const buildIdentity = resolveBuildIdentity()
  if (args.broker) {
    await runBrokerDaemon(args, buildIdentity)
  } else {
    await runStdioProxy(args, buildIdentity)
  }
}

void main().catch(error => {
  logStderr('fatal startup error: ' + String(error))
  process.exit(1)
})
