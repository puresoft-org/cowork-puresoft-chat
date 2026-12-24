import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createExtensionManifest, validateExtensionManifest } from '../src/manifest.ts'

const MAX_HTML_BYTES = 16 * 1024 * 1024
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const chatCoreDir = join(rootDir, 'vendor', 'chat-core')
const bundleDir = join(rootDir, 'bundle')

function escapeInlineTag(source, tagName) {
  return source.replace(new RegExp(`</${tagName}`, 'gi'), `<\\/${tagName}`)
}

async function computeSourceBuildHash() {
  const hash = createHash('sha256')
  for (const dir of ['src', 'vendor/chat-core', 'vendor/chat-core/sdk']) {
    const names = (await readdir(join(rootDir, dir))).filter(name => /\.(ts|css|html)$/.test(name)).sort()
    for (const name of names) {
      hash.update(dir + '/' + name + '\0')
      hash.update(await readFile(join(rootDir, dir, name)))
    }
  }
  return hash.digest('hex').slice(0, 16)
}

async function buildExtension() {
  await mkdir(bundleDir, { recursive: true })

  const buildHash = await computeSourceBuildHash()
  const serverOut = join(bundleDir, 'server.js')
  // Broker upgrades compare build times. Preserve the timestamp on an unchanged rebuild.
  const previous = await readFile(serverOut, 'utf8').catch(() => '')
  const stamp = previous.match(/^\/\/ Puresoft Chat build ([a-f0-9]{16}) (\d+)$/m)
  const buildTime = stamp?.[1] === buildHash ? Number(stamp[2]) : Date.now()

  // 1. Validate & emit gemini-extension.json
  const manifest = createExtensionManifest()
  const manifestErrors = validateExtensionManifest(manifest)
  if (manifestErrors.length) {
    throw new Error('Invalid gemini-extension.json:\n- ' + manifestErrors.join('\n- '))
  }
  const manifestPath = join(rootDir, 'gemini-extension.json')
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')

  // 2. Bundle Node 22+ stdio MCP Server + --broker daemon into a single self-contained file
  const tsconfigPath = join(rootDir, 'tsconfig.json')
  await build({
    entryPoints: [join(rootDir, 'src', 'server-main.ts')],
    outfile: serverOut,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    tsconfig: tsconfigPath,
    minify: false,
    sourcemap: false,
    define: {
      __PURESOFT_BUILD_HASH__: JSON.stringify(buildHash),
      __PURESOFT_BUILD_TIME__: String(buildTime),
    },
    banner: {
      js: `// Puresoft Chat build ${buildHash} ${buildTime}`,
    },
  })

  // 3. Bundle browser frontend JS + CSS and inline into single-file app.html
  const jsBundle = await build({
    entryPoints: [join(rootDir, 'src', 'panel-entry.ts')],
    bundle: true,
    write: false,
    platform: 'browser',
    target: 'es2022',
    format: 'esm',
    tsconfig: tsconfigPath,
    minify: true,
    sourcemap: false,
  })
  const jsCode = jsBundle.outputFiles[0]?.text ?? ''
  if (!jsCode.trim()) throw new Error('Frontend JS bundle is empty')

  const [baseHtml, baseCss, themeCss] = await Promise.all([
    readFile(join(chatCoreDir, 'chat.html'), 'utf8'),
    readFile(join(chatCoreDir, 'chat.css'), 'utf8'),
    readFile(join(rootDir, 'src', 'cowork-theme.css'), 'utf8'),
  ])

  const cssBundle = await build({
    stdin: {
      contents: `${baseCss}\n${themeCss}`,
      loader: 'css',
      resolveDir: chatCoreDir,
    },
    bundle: true,
    write: false,
    minify: true,
  })
  const cssCode = cssBundle.outputFiles[0]?.text ?? ''

  const cssLinkRe = /<link\s+rel=["']stylesheet["']\s+href=["']\.\/chat\.css["']\s*\/?>/i
  const scriptTagRe = /<script\s+type=["']module["']\s+src=["']\.\/chat-ui\.ts["']\s*><\/script>/i
  if (!cssLinkRe.test(baseHtml)) throw new Error('Expected stylesheet link in chat.html')
  if (!scriptTagRe.test(baseHtml)) throw new Error('Expected chat-ui.ts script tag in chat.html')

  const inlinedHtml = baseHtml
    .replace(cssLinkRe, () => `<style>${escapeInlineTag(cssCode, 'style')}</style>`)
    .replace(scriptTagRe, () => `<script type="module">${escapeInlineTag(jsCode, 'script')}</script>`)

  const htmlBytes = Buffer.byteLength(inlinedHtml, 'utf8')
  if (htmlBytes >= MAX_HTML_BYTES) {
    throw new Error(`app.html exceeds 16 MiB MCP App limit (${htmlBytes} bytes)`)
  }

  const htmlOut = join(bundleDir, 'app.html')
  await writeFile(htmlOut, inlinedHtml, 'utf8')

  const [manifestStat, serverStat, htmlStat] = await Promise.all([
    stat(manifestPath),
    stat(serverOut),
    stat(htmlOut),
  ])

  console.log('Built Tuanjie Cowork extension into:', rootDir)
  console.log(`  buildHash             : ${buildHash}`)
  console.log(`  gemini-extension.json : ${(manifestStat.size / 1024).toFixed(1)} KiB`)
  console.log(`  bundle/server.js      : ${(serverStat.size / 1024).toFixed(1)} KiB`)
  console.log(`  bundle/app.html       : ${(htmlStat.size / 1024).toFixed(1)} KiB (limit 16384 KiB)`)
}

await buildExtension()
