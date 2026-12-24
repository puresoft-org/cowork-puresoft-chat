import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { SecureDataStore, getCurrentWindowsUserSid, type SecretCipher } from '../src/secure-store.ts'
import { DEFAULT_SERVER_URL } from '../src/types.ts'

const execFileAsync = promisify(execFile)

function createMockCipher(): SecretCipher {
  return {
    format: 'dpapi-v1',
    async protect(plaintextUtf8: string) {
      return Buffer.from('ENC:' + plaintextUtf8, 'utf8').toString('base64')
    },
    async unprotect(ciphertextBase64: string) {
      const decoded = Buffer.from(ciphertextBase64, 'base64').toString('utf8')
      assert.ok(decoded.startsWith('ENC:'), 'expected mock cipher prefix')
      return decoded.slice(4)
    },
  }
}

test('SecureDataStore persists secrets, storage and settings with ACL hardening', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'puresoft-cowork-store-'))
  const hardened: Array<{ target: string; isDir: boolean }> = []
  try {
    const store = new SecureDataStore({
      dataDir: dir,
      cipher: createMockCipher(),
      hardenAcl: async (target, isDir) => {
        hardened.push({ target, isDir })
      },
    })

    assert.equal(await store.settings.get('serverUrl'), DEFAULT_SERVER_URL)
    assert.equal(await store.secrets.get('userSession'), undefined)

    await store.secrets.set('userSession', JSON.stringify({ accessToken: 'tok_1', refreshToken: 'ref_1' }))
    assert.equal(
      await store.secrets.get('userSession'),
      JSON.stringify({ accessToken: 'tok_1', refreshToken: 'ref_1' }),
    )
    assert.ok(hardened.some(h => h.isDir && h.target === dir))
    assert.ok(hardened.some(h => !h.isDir && h.target.endsWith('secrets.json')))

    const diskRaw = await readFile(join(dir, 'secrets.json'), 'utf8')
    assert.ok(diskRaw.includes('"__format": "dpapi-v1"'))
    assert.ok(!diskRaw.includes('tok_1'), 'plaintext token must not appear on disk')

    await store.storage.set('chat:cache:test', { rooms: 2, ok: true })
    assert.deepEqual(await store.storage.get('chat:cache:test'), { rooms: 2, ok: true })
    await store.storage.delete('chat:cache:test')
    assert.equal(await store.storage.get('chat:cache:test'), undefined)

    const changed: string[] = []
    const unsub = store.settings.onDidChange(({ key }) => changed.push(key))
    await store.settings.set('serverUrl', 'https://example.test/chat')
    assert.equal(await store.settings.get('serverUrl'), 'https://example.test/chat')
    assert.deepEqual(changed, ['serverUrl'])
    unsub()

    await store.secrets.delete('userSession')
    assert.equal(await store.secrets.get('userSession'), undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('SecureDataStore encrypts secrets with real Windows DPAPI and migrates Phase 1 plaintext seamlessly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'puresoft-cowork-dpapi-'))
  try {
    const secretsPath = join(dir, 'secrets.json')
    const legacySession = JSON.stringify({
      serverUrl: DEFAULT_SERVER_URL,
      accessToken: 'legacy_access_中文_🔐',
      refreshToken: 'legacy_refresh_token_xyz',
      userId: 'u_legacy',
    })
    // Simulate a Phase 1 plaintext secrets.json written before Phase 2 upgrade.
    await writeFile(secretsPath, JSON.stringify({ userSession: legacySession }, null, 2) + '\n', 'utf8')

    if (process.platform !== 'win32') await chmod(secretsPath, 0o644)
    const logs: string[] = []
    const store1 = new SecureDataStore({
      dataDir: dir,
      log: msg => logs.push(msg),
    })

    // Reading legacy file must return exact session AND auto-upgrade file to DPAPI on Windows.
    const migratedVal = await store1.secrets.get('userSession')
    assert.equal(migratedVal, legacySession)

    const rawAfterMigrate = await readFile(secretsPath, 'utf8')
    if (process.platform === 'win32') {
      assert.equal(store1.encryptionFormat, 'dpapi-v1')
      const parsed = JSON.parse(rawAfterMigrate) as { __format?: string; payload?: string }
      assert.equal(parsed.__format, 'dpapi-v1')
      assert.equal(typeof parsed.payload, 'string')
      assert.ok(parsed.payload!.length > 40)
      assert.ok(!rawAfterMigrate.includes('legacy_access_'), 'legacy plaintext must be replaced by DPAPI ciphertext')
      assert.ok(!rawAfterMigrate.includes('legacy_refresh_token_xyz'))
      assert.ok(logs.some(l => l.includes('migrated legacy plaintext secrets.json to dpapi-v1')))

      // A brand-new store instance must decrypt the DPAPI file cleanly.
      const store2 = new SecureDataStore({ dataDir: dir })
      assert.equal(await store2.secrets.get('userSession'), legacySession)

      // Writing a rotated token updates DPAPI ciphertext cleanly.
      const rotated = JSON.stringify({ accessToken: 'rotated_tok_2', refreshToken: 'rotated_ref_2' })
      await store2.secrets.set('userSession', rotated)
      const store3 = new SecureDataStore({ dataDir: dir })
      assert.equal(await store3.secrets.get('userSession'), rotated)

      // Verify NTFS ACLs are still tightened.
      const sid = await getCurrentWindowsUserSid()
      assert.match(sid, /^S-1-/)
      const { stdout } = await execFileAsync('icacls.exe', [secretsPath], { windowsHide: true })
      assert.doesNotMatch(stdout, /\(I\)/)
      assert.match(stdout, /SYSTEM:\(F\)|S-1-5-18:\(F\)/i)
    } else {
      const info = await stat(secretsPath)
      assert.equal(info.mode & 0o777, 0o600)
      await chmod(secretsPath, 0o640)
      assert.equal(await store1.secrets.get('userSession'), legacySession)
      assert.equal((await stat(secretsPath)).mode & 0o777, 0o600)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
