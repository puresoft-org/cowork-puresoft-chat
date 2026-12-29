import {
  EXTENSION_NAME,
  EXTENSION_VERSION,
  SERVER_NAME,
  SURFACE_ID,
  UI_RESOURCE_URI,
} from './types.ts'

export interface SurfaceTranslation {
  title: string
  description?: string
}

export interface ExtensionSurface {
  id: string
  title: string
  server: string
  resourceUri: string
  description?: string
  preferredWidth?: number
  translations?: Record<string, SurfaceTranslation>
}

export interface ExtensionManifest {
  name: string
  version: string
  description: string
  mcpServers: Record<string, { command: string; args: string[] }>
  ui: {
    surfaces: ExtensionSurface[]
  }
}

export function createExtensionManifest(): ExtensionManifest {
  return {
    name: EXTENSION_NAME,
    version: EXTENSION_VERSION,
    description: '在 Tuanjie Cowork 右侧栏收发 Puresoft 消息、图片、视频和表情包。',
    mcpServers: {
      [SERVER_NAME]: {
        command: 'node',
        args: [
          '${extensionPath}${/}bundle${/}server.js',
          '--data-dir',
          '${extensionDataPath}',
          '--workspace',
          '${workspacePath}',
        ],
      },
    },
    ui: {
      surfaces: [
        {
          id: SURFACE_ID,
          title: 'Puresoft 聊天',
          server: SERVER_NAME,
          resourceUri: UI_RESOURCE_URI,
          description: '收发 Puresoft 消息、图片、视频和表情包',
          translations: {
            zh: { title: 'Puresoft 聊天', description: '收发 Puresoft 消息、图片、视频和表情包' },
            en: { title: 'Puresoft Chat', description: 'Send and receive Puresoft messages, images, videos, and stickers' },
          },
          preferredWidth: 440,
        },
      ],
    },
  }
}

export function validateExtensionManifest(manifest: unknown): string[] {
  const errors: string[] = []
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest must be a JSON object']
  }
  const m = manifest as Record<string, unknown>
  if (typeof m.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(m.name)) {
    errors.push('name must be a non-empty lowercase slug')
  }
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+/.test(m.version)) {
    errors.push('version must be a valid semver string')
  }
  if (typeof m.description !== 'string' || !m.description.trim()) {
    errors.push('description must be a non-empty string')
  }
  const servers = m.mcpServers
  if (!servers || typeof servers !== 'object' || Array.isArray(servers) || !Object.keys(servers).length) {
    errors.push('mcpServers must declare at least one MCP server')
  } else {
    for (const [name, cfg] of Object.entries(servers as Record<string, unknown>)) {
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
        errors.push(`mcpServers.${name} must be an object`)
        continue
      }
      const c = cfg as Record<string, unknown>
      if (typeof c.command !== 'string' || !c.command.trim()) {
        errors.push(`mcpServers.${name}.command must be a non-empty string`)
      }
      if (!Array.isArray(c.args) || !c.args.every(arg => typeof arg === 'string')) {
        errors.push(`mcpServers.${name}.args must be a string array`)
      }
    }
  }
  const ui = m.ui as Record<string, unknown> | undefined
  if (!ui || typeof ui !== 'object' || !Array.isArray(ui.surfaces) || !ui.surfaces.length) {
    errors.push('ui.surfaces must be a non-empty array')
  } else {
    const serverNames = servers && typeof servers === 'object' ? Object.keys(servers) : []
    const seenIds = new Set<string>()
    for (const [index, surface] of ui.surfaces.entries()) {
      const prefix = `ui.surfaces[${index}]`
      if (!surface || typeof surface !== 'object' || Array.isArray(surface)) {
        errors.push(`${prefix} must be an object`)
        continue
      }
      const s = surface as Record<string, unknown>
      if (typeof s.id !== 'string' || !s.id.trim()) errors.push(`${prefix}.id is required`)
      else if (seenIds.has(s.id)) errors.push(`${prefix}.id duplicate: ${s.id}`)
      else seenIds.add(s.id)
      if (typeof s.title !== 'string' || !s.title.trim()) errors.push(`${prefix}.title is required`)
      if (typeof s.server !== 'string' || !serverNames.includes(s.server)) {
        errors.push(`${prefix}.server must reference a declared mcpServers entry`)
      }
      if (typeof s.resourceUri !== 'string' || !/^ui:\/\/.+/.test(s.resourceUri)) {
        errors.push(`${prefix}.resourceUri must match /^ui:\\/\\/.+/`)
      }
      if (s.preferredWidth !== undefined && (typeof s.preferredWidth !== 'number' || s.preferredWidth < 200 || s.preferredWidth > 1600)) {
        errors.push(`${prefix}.preferredWidth must be a number between 200 and 1600`)
      }
      if (s.translations !== undefined) {
        if (!s.translations || typeof s.translations !== 'object' || Array.isArray(s.translations)) {
          errors.push(`${prefix}.translations must be an object`)
        } else {
          for (const [lang, entry] of Object.entries(s.translations as Record<string, unknown>)) {
            if (!entry || typeof entry !== 'object' || typeof (entry as Record<string, unknown>).title !== 'string') {
              errors.push(`${prefix}.translations.${lang}.title must be a string`)
            }
          }
        }
      }
    }
  }
  return errors
}
