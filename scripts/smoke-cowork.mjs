import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  let coworkBin = process.env.COWORK_CLI || ''
  let codelyBin = process.env.CODELY_CLI || ''
  let workspace = process.env.COWORK_WORKSPACE || ''
  let session = process.env.CODELY_GOAL_SESSION_ID || ''
  let scope = 'user'
  let skipInstall = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--cowork' && argv[i + 1]) coworkBin = argv[++i]
    else if (arg === '--codely' && argv[i + 1]) codelyBin = argv[++i]
    else if (arg === '--workspace' && argv[i + 1]) workspace = argv[++i]
    else if (arg === '--session' && argv[i + 1]) session = argv[++i]
    else if (arg === '--scope' && argv[i + 1]) scope = argv[++i]
    else if (arg === '--skip-install') skipInstall = true
  }

  const cliDir = join(
    process.env.LOCALAPPDATA || '',
    'Programs',
    'Tuanjie Cowork',
    'cli',
    'bin',
    'win32-x64',
  )
  if (!coworkBin) {
    const defaultWin = join(cliDir, 'cowork.cmd')
    coworkBin = existsSync(defaultWin) ? defaultWin : 'cowork'
  }
  if (!codelyBin) {
    const defaultCodely = join(cliDir, 'codely.exe')
    codelyBin = existsSync(defaultCodely) ? defaultCodely : 'codely'
  }

  return { coworkBin, codelyBin, workspace, session, scope, skipInstall }
}

function quoteCmdArg(arg) {
  if (!/[\s"&|<>^()]/.test(arg)) return arg
  return `"${arg.replace(/"/g, '""')}"`
}

async function execCli(bin, args) {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
    const commandLine = [quoteCmdArg(bin), ...args.map(quoteCmdArg)].join(' ')
    return execFileAsync('cmd.exe', ['/d', '/s', '/c', `"${commandLine}"`], {
      timeout: 60_000,
      windowsHide: true,
      windowsVerbatimArguments: true,
      maxBuffer: 4 * 1024 * 1024,
    })
  }
  return execFileAsync(bin, args, {
    timeout: 60_000,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  })
}

async function runCoworkJson(coworkBin, args) {
  const { stdout, stderr } = await execCli(coworkBin, args)
  const text = stdout.trim()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`Non-JSON output from cowork ${args.join(' ')}: ${text || stderr}`)
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  for (const file of ['gemini-extension.json', 'bundle/server.js', 'bundle/app.html']) {
    if (!existsSync(join(rootDir, file))) throw new Error(`Missing ${file}; run "npm run build" first.`)
  }

  let workspace = opts.workspace
  if (!workspace) {
    const wsList = await runCoworkJson(opts.coworkBin, ['workspace', 'list', '--json'])
    const first = wsList?.workspaces?.[0]?.path
    if (!first) throw new Error('No Cowork workspace found; pass --workspace <path>')
    workspace = first
  }

  let session = opts.session
  if (!session) {
    const sessList = await runCoworkJson(opts.coworkBin, ['session', 'list', '--workspace', workspace, '--json'])
    const sessions = Array.isArray(sessList?.sessions) ? sessList.sessions : []
    const active = sessions.find(s => s.selected || s.active || s.state === 'active') || sessions[0]
    const activeId = active?.sessionId || active?.id
    if (!activeId) {
      throw new Error(`No Cowork session found for ${workspace}; open Cowork main window or pass --session <id>`)
    }
    session = activeId
  }

  const scopeArgs = ['--workspace', workspace, '--session', session, '--json']

  if (!opts.skipInstall) {
    if (opts.scope === 'workspace') {
      console.log('1. Installing / updating extension (workspace scope):', rootDir)
      let installed
      try {
        installed = await runCoworkJson(opts.coworkBin, ['apps', 'install', rootDir, '--update', ...scopeArgs])
      } catch {
        installed = await runCoworkJson(opts.coworkBin, ['apps', 'install', rootDir, ...scopeArgs])
      }
      if (installed?.ok === false) throw new Error('Install failed: ' + JSON.stringify(installed))
      console.log('   install OK:', JSON.stringify(installed))
    } else {
      console.log('1. Installing / updating extension (user scope):', rootDir)
      await execCli(opts.codelyBin, ['extensions', 'uninstall', 'puresoft-chat', '--scope', 'user']).catch(() => {})
      const { stdout } = await execCli(opts.codelyBin, [
        'extensions', 'install', rootDir, '--scope', 'user', '--consent',
      ])
      console.log('   install OK:', stdout.trim().split(/\r?\n/).at(-1))
    }
  }

  console.log('2. Checking apps list (model tools must not leak app-only RPCs) & status...')
  const listed = await runCoworkJson(opts.coworkBin, ['apps', 'list', ...scopeArgs])
  const leaked = (listed?.tools || []).filter(t => String(t.toolName || t.name || '').startsWith('puresoft_chat_'))
  if (leaked.length) {
    throw new Error('App-only tools leaked into model tool list: ' + JSON.stringify(leaked))
  }
  console.log(`   list OK (model tools: ${(listed?.tools || []).length}, leaked app-only tools: 0)`)

  const status = await runCoworkJson(opts.coworkBin, ['apps', 'status', 'puresoft-chat', ...scopeArgs])
  console.log('   status:', JSON.stringify(status))

  console.log('3. Opening puresoft-chat surface (chat)...')
  const opened = await runCoworkJson(opts.coworkBin, [
    'apps', 'open', 'puresoft-chat', '--surface', 'chat', '--reveal', 'when-ready', ...scopeArgs,
  ])
  if (opened?.ok === false) throw new Error('Open failed: ' + JSON.stringify(opened))
  console.log('   open OK:', JSON.stringify(opened))

  const tabId = opened?.tabId || opened?.tab?.id || opened?.id
  if (!tabId) throw new Error('Unable to determine tabId from open response: ' + JSON.stringify(opened))

  console.log('4. Observing rendered DOM...')
  const observed = await runCoworkJson(opts.coworkBin, ['apps', 'observe', tabId, ...scopeArgs])
  console.log(`   observe OK (nodes: ${observed?.nodes?.length ?? 0}, title: ${observed?.title ?? ''})`)

  console.log('5. Checking MCP App handshake, subscription, sandbox origin, theme & shared Broker...')
  const evalResult = await runCoworkJson(opts.coworkBin, [
    'apps', 'evaluate', tabId,
    '--expression',
    "(async () => { const broker = await window.__puresoftCoworkHost?.getBrokerInfo?.(); const diag = window.__puresoftCoworkHost?.getDiagnostics?.(); return { diag, broker, origin: location.origin, title: document.title, theme: document.documentElement.dataset.theme, hasLogin: !!document.querySelector('#login'), hasMain: !!document.querySelector('main') }; })()",
    ...scopeArgs,
  ])
  console.log('   evaluate:', JSON.stringify(evalResult))
  const val = evalResult?.value
  if (!val?.diag?.handshakeReady) {
    throw new Error('MCP App handshake did not complete: ' + JSON.stringify(evalResult))
  }
  if (!val?.diag?.subscribed) {
    throw new Error('MCP App resources/subscribe did not succeed: ' + JSON.stringify(evalResult))
  }
  if (!String(val?.origin || '').startsWith('codely-sandbox://')) {
    throw new Error('Unexpected iframe origin: ' + String(val?.origin))
  }
  if (val?.broker?.mode !== 'broker' || !(val?.broker?.pid > 0)) {
    throw new Error('Expected shared local broker mode with valid PID: ' + JSON.stringify(val?.broker))
  }

  console.log('6. Verifying end-to-end real-time push (broker -> notifications/resources/updated -> iframe drain)...')
  const pushResult = await runCoworkJson(opts.coworkBin, [
    'apps', 'evaluate', tabId,
    '--expression',
    "(async () => { const before = window.__puresoftCoworkHost.getDiagnostics(); const probe = await window.__puresoftCoworkHost.probePush(); const deadline = Date.now() + 5000; let after = window.__puresoftCoworkHost.getDiagnostics(); while (Date.now() < deadline && (after.eventCursor < probe.cursor || after.pushNotificationCount <= before.pushNotificationCount)) { await new Promise(r => setTimeout(r, 80)); after = window.__puresoftCoworkHost.getDiagnostics(); } return { before, probe, after }; })()",
    ...scopeArgs,
  ])
  console.log('   push verification:', JSON.stringify(pushResult))
  const pv = pushResult?.value
  if (!(pv?.after?.eventCursor >= pv?.probe?.cursor && pv?.after?.eventCursor > 0)) {
    throw new Error('Iframe did not advance eventCursor after broker push: ' + JSON.stringify(pushResult))
  }
  if (!(pv?.after?.pushNotificationCount > pv?.before?.pushNotificationCount)) {
    throw new Error('Cowork host did not deliver notifications/resources/updated to iframe: ' + JSON.stringify(pushResult))
  }

  console.log('7. Checking console logs...')
  const consoleOut = await runCoworkJson(opts.coworkBin, ['apps', 'console', tabId, ...scopeArgs])
  const entries = consoleOut?.entries || consoleOut?.logs || []
  const errors = entries.filter(e => e.level === 'error')
  console.log(`   console entries: ${entries.length}, errors: ${errors.length}`)
  if (errors.length) {
    throw new Error('Console errors detected: ' + JSON.stringify(errors))
  }

  console.log('SMOKE TEST PASSED')
}

main().catch(error => {
  console.error('SMOKE TEST FAILED:', error instanceof Error ? error.message : String(error))
  process.exit(1)
})
