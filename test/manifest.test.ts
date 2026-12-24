import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createExtensionManifest, validateExtensionManifest } from '../src/manifest.ts'
import { EXTENSION_NAME, SERVER_NAME, SURFACE_ID, UI_RESOURCE_URI } from '../src/types.ts'

test('createExtensionManifest produces a valid Tuanjie Cowork MCP App manifest', () => {
  const manifest = createExtensionManifest()
  const installed = JSON.parse(readFileSync(new URL('../gemini-extension.json', import.meta.url), 'utf8'))
  assert.deepEqual(installed, manifest)
  assert.deepEqual(validateExtensionManifest(manifest), [])
  assert.equal(manifest.name, EXTENSION_NAME)
  assert.equal(manifest.mcpServers[SERVER_NAME].command, 'node')
  assert.ok(manifest.mcpServers[SERVER_NAME].args.includes('${extensionPath}${/}bundle${/}server.js'))
  assert.ok(manifest.mcpServers[SERVER_NAME].args.includes('${extensionDataPath}'))

  assert.equal(manifest.ui.surfaces.length, 1)
  const surface = manifest.ui.surfaces[0]
  assert.equal(surface.id, SURFACE_ID)
  assert.equal(surface.server, SERVER_NAME)
  assert.equal(surface.resourceUri, UI_RESOURCE_URI)
  assert.equal(surface.preferredWidth, 440)
  assert.equal(surface.translations?.zh?.title, 'Puresoft 聊天')
  assert.equal(surface.translations?.en?.title, 'Puresoft Chat')
})

test('validateExtensionManifest rejects missing server references and invalid resource URIs', () => {
  const bad = createExtensionManifest()
  bad.ui.surfaces[0].server = 'missing-server'
  bad.ui.surfaces[0].resourceUri = 'https://example.com/app.html'
  bad.ui.surfaces[0].preferredWidth = 50
  const errors = validateExtensionManifest(bad)
  assert.ok(errors.some(e => e.includes('.server')))
  assert.ok(errors.some(e => e.includes('.resourceUri')))
  assert.ok(errors.some(e => e.includes('.preferredWidth')))
})
