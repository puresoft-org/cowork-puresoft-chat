import { execFile } from 'node:child_process'
import { formatMentionsPlainText, mentionResolver, mentionStarts, scanMentions, type MentionContext } from '../vendor/chat-core/chat-mentions.ts'
import { updateFriend, updateUser } from '../vendor/chat-core/chat-profiles.ts'
import type { ChatEvent, Contact } from '../vendor/chat-core/chat-protocol.ts'
import type { ConversationSummary, Message, User } from '../vendor/chat-core/sdk/types.ts'

export interface ToastPayload {
  title: string
  body: string
  tag: string
  group: string
}

export type ToastDeliverer = (payload: ToastPayload) => Promise<void>

const COWORK_AUMID = 'dev.codelycowork.desktop'
const FALLBACK_PS_AUMID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'

const PS_TOAST_SCRIPT = Buffer.from([
  '$ms = New-Object System.IO.MemoryStream',
  '[Console]::OpenStandardInput().CopyTo($ms)',
  '$payload = [System.Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json',
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
  '$title = [System.Security.SecurityElement]::Escape([string]$payload.title)',
  '$body = [System.Security.SecurityElement]::Escape([string]$payload.body)',
  '$xmlStr = "<toast><visual><binding template=""ToastGeneric""><text>$title</text><text>$body</text></binding></visual></toast>"',
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
  '$xml.LoadXml($xmlStr)',
  '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
  'if ($payload.tag) { $toast.Tag = [string]$payload.tag }',
  'if ($payload.group) { $toast.Group = [string]$payload.group }',
  `$appIds = @('${COWORK_AUMID}', '${FALLBACK_PS_AUMID}')`,
  'foreach ($id in $appIds) {',
  '  try {',
  '    $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id)',
  '    $notifier.Show($toast)',
  '    break',
  '  } catch {}',
  '}',
].join('\n'), 'utf16le').toString('base64')

export function deliverWindowsToast(payload: ToastPayload): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve()
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      PS_TOAST_SCRIPT,
    ], {
      windowsHide: true,
      timeout: 15_000,
    }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(`Toast delivery failed: ${stderr?.trim() || error.message}`))
        return
      }
      resolve()
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(Buffer.from(JSON.stringify(payload), 'utf8'))
  })
}

// Old Cowork clients also notified for a manually typed display name.
// This fallback is used only when the server supplied no mention identities.
export function isMentioningUser(content: string, me: Pick<User, 'username' | 'display_name'>): boolean {
  if ([...scanMentions(content).values()].includes(me.username.toLowerCase())) return true
  const name = me.display_name.trim().toLowerCase()
  if (!name) return false
  for (const start of mentionStarts(content)) {
    const end = start + 1 + name.length
    if (content.slice(start + 1, end).toLowerCase() === name &&
        (end === content.length || /[\s\p{P}]/u.test(content[end]))) return true
  }
  return false
}

export function formatNotificationPreview(message: Message, context: MentionContext = {}): string {
  if (message.type === 'sticker') return '[表情]'
  const prefix = message.type === 'image' ? '[图片] ' : message.type === 'video' ? '[视频] ' : ''
  const text = formatMentionsPlainText(message.content, mentionResolver(context, message.mentions))
  const raw = (prefix + text).replace(/\s+/g, ' ').trim()
  if (!raw) return '发来一条新消息'
  return raw.length > 120 ? raw.slice(0, 119) + '…' : raw
}

export interface BackgroundNotifierOptions {
  hasVisibleClient: () => boolean
  isEnabled: () => Promise<boolean>
  deliver?: ToastDeliverer
  now?: () => number
  cooldownMs?: number
  globalMinIntervalMs?: number
  log?: (message: string) => void
}

export class BackgroundToastNotifier {
  private readonly hasVisibleClient: () => boolean
  private readonly isEnabled: () => Promise<boolean>
  private readonly deliver: ToastDeliverer
  private readonly now: () => number
  private readonly cooldownMs: number
  private readonly globalMinIntervalMs: number
  private readonly log: (message: string) => void

  private me?: Pick<User, 'id' | 'username' | 'display_name'>
  private friends: Contact[] = []
  private readonly conversations = new Map<string, ConversationSummary>()
  private readonly seenMessageIds = new Set<string>()
  private readonly seenOrder: string[] = []
  private readonly lastNotifiedByConv = new Map<string, number>()
  private lastGlobalNotifiedAt = 0

  constructor(options: BackgroundNotifierOptions) {
    this.hasVisibleClient = options.hasVisibleClient
    this.isEnabled = options.isEnabled
    this.deliver = options.deliver ?? deliverWindowsToast
    this.now = options.now ?? (() => Date.now())
    this.cooldownMs = options.cooldownMs ?? 5_000
    this.globalMinIntervalMs = options.globalMinIntervalMs ?? 1_000
    this.log = options.log ?? (() => {})
  }

  updateBootstrap(me: Pick<User, 'id' | 'username' | 'display_name'>, conversations: ConversationSummary[], friends?: Contact[]): void {
    if (me.id !== this.me?.id) this.clearSession()
    this.me = { id: me.id, username: me.username, display_name: me.display_name }
    if (friends) this.updateFriends(friends)
    this.conversations.clear()
    for (const conv of conversations) this.updateConversation(conv)
  }

  updateFriends(friends: Contact[]): void {
    this.friends = friends.map(friend => ({ ...friend }))
  }

  updateConversation(conv: ConversationSummary): void {
    // Profile changes must not mutate a bootstrap or a queued event shared with the panel.
    this.conversations.set(conv.id, { ...conv, members: conv.members.map(m => ({ ...m })), last_message: null })
  }

  clearSession(): void {
    this.me = undefined
    this.friends = []
    this.conversations.clear()
    this.seenMessageIds.clear()
    this.seenOrder.length = 0
    this.lastNotifiedByConv.clear()
    this.lastGlobalNotifiedAt = 0
  }

  async handleEvent(event: ChatEvent): Promise<boolean> {
    if (event.event === 'signedOut') {
      this.clearSession()
      return false
    }
    if (event.event === 'conversation.updated') {
      this.updateConversation(event.data.conversation)
      return false
    }
    if (event.event === 'user.updated') {
      updateUser({ me: this.me, friends: this.friends }, [...this.conversations.values()], event.data.user)
      return false
    }
    if (event.event === 'friend.updated' || event.event === 'friend.accepted') {
      updateFriend({ me: this.me, friends: this.friends }, [...this.conversations.values()], { ...event.data.friend })
      return false
    }
    if (event.event === 'friend.removed') {
      this.friends = this.friends.filter(friend => friend.user_id !== event.data.user_id)
      return false
    }
    if (event.event !== 'message.new' && event.event !== 'message.update') {
      return false
    }

    const message = event.data.message
    const me = this.me
    if (!message || !me) return false
    if (message.sender_id === me.id) return false
    if (message.type === 'system' || message.status !== 'normal') return false
    if (this.seenMessageIds.has(message.id)) return false

    const conv = this.conversations.get(message.conversation_id)
    if (!conv) return false

    const isDm = conv.type === 'dm'
    const isGroupMention = conv.type === 'group' && (message.mentions
      ? message.mentions.some(mention => mention.user_id === me.id)
      : isMentioningUser(message.content, me))
    if (!isDm && !isGroupMention) return false

    // Remember this message ID even if suppressed by visibility/settings so we never replay it later.
    this.rememberMessageId(message.id)

    if (this.hasVisibleClient()) return false

    let enabled = true
    try {
      enabled = await this.isEnabled()
    } catch {
      enabled = true
    }
    if (!enabled || this.me?.id !== me.id) return false

    const ts = this.now()
    const lastConvAt = this.lastNotifiedByConv.get(conv.id) ?? 0
    if (ts - lastConvAt < this.cooldownMs) return false
    if (ts - this.lastGlobalNotifiedAt < this.globalMinIntervalMs) return false

    this.lastNotifiedByConv.set(conv.id, ts)
    this.lastGlobalNotifiedAt = ts

    const senderName = message.sender?.display_name || message.sender?.username || '新消息'
    const preview = formatNotificationPreview(message, { me: this.me, members: conv.members, friends: this.friends })
    const title = isDm ? `Puresoft · ${senderName}` : `Puresoft · ${conv.title}`
    const body = isDm ? preview : `${senderName}: ${preview}`
    const tag = conv.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'chat'

    try {
      await this.deliver({ title, body, tag, group: 'puresoft-chat' })
      return true
    } catch (error) {
      this.log('warn: failed to deliver Windows toast: ' + String(error))
      return false
    }
  }

  private rememberMessageId(id: string): void {
    if (this.seenMessageIds.has(id)) return
    this.seenMessageIds.add(id)
    this.seenOrder.push(id)
    if (this.seenOrder.length > 256) {
      const oldest = this.seenOrder.shift()
      if (oldest) this.seenMessageIds.delete(oldest)
    }
  }
}
