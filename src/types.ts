import type { ChatEvent } from '../vendor/chat-core/chat-protocol.ts'

export const EXTENSION_NAME = 'puresoft-chat'
export const EXTENSION_VERSION = '1.0.0'
export const SERVER_NAME = 'puresoft-chat'
export const SURFACE_ID = 'chat'
export const UI_RESOURCE_URI = 'ui://puresoft-chat/main.html'
export const EVENTS_RESOURCE_URI = 'puresoft://events'
export const UI_RESOURCE_MIME = 'text/html;profile=mcp-app'
export const MCP_APPS_PROTOCOL_VERSION = '2026-01-26'
export const DEFAULT_SERVER_URL = 'https://kr.puresoft.dpdns.org/chat'

export const CHAT_METHODS = [
  'chat.getBootstrap',
  'chat.getCachedBootstrap',
  'chat.cachedMessages',
  'chat.syncRoom',
  'chat.loginKey',
  'chat.logout',
  'chat.listContacts',
  'chat.searchUsers',
  'chat.sendFriendRequest',
  'chat.respondFriendRequest',
  'chat.removeFriend',
  'chat.openDM',
  'chat.createGroup',
  'chat.addGroupMembers',
  'chat.listMessages',
  'chat.sendMessage',
  'chat.recallMessage',
  'chat.markRead',
  'chat.sendTyping',
  'chat.uploadImage',
  'chat.readClipboardImages',
  'chat.discardClipboardImages',
  'chat.discardUpload',
  'chat.uploadAttachment',
  'chat.listStickers',
  'chat.saveSticker',
  'chat.deleteSticker',
  'chat.uploadSticker',
  'chat.getImageData',
  'chat.getVideoData',
  'chat.releaseVideo',
  'chat.getVideoUrl',
  'chat.getWorkspaceContext',
] as const

export type ChatMethod = (typeof CHAT_METHODS)[number]

export const POLL_EVENTS_TOOL = 'puresoft_chat_pollEvents'
export const SET_VISIBILITY_TOOL = 'puresoft_chat_setVisibility'
export const GET_BROKER_INFO_TOOL = 'puresoft_chat_getBrokerInfo'
export const PROBE_PUSH_TOOL = 'puresoft_chat_probePush'

export const INTERNAL_APP_TOOLS = [
  POLL_EVENTS_TOOL,
  SET_VISIBILITY_TOOL,
  GET_BROKER_INFO_TOOL,
  PROBE_PUSH_TOOL,
] as const

const TOOL_PREFIX = 'puresoft_chat_'

export function toMcpToolName(method: ChatMethod): string {
  return TOOL_PREFIX + method.slice('chat.'.length)
}

export function fromMcpToolName(toolName: string): ChatMethod | undefined {
  if (!toolName.startsWith(TOOL_PREFIX)) return undefined
  const candidate = 'chat.' + toolName.slice(TOOL_PREFIX.length)
  return (CHAT_METHODS as readonly string[]).includes(candidate) ? (candidate as ChatMethod) : undefined
}

export interface PollEventsResult {
  cursor: number
  epoch: string
  events: ChatEvent[]
  reset: boolean
}

export interface BuildIdentity {
  buildVersion: string
  buildHash: string
  buildTime: number
}

export interface BrokerStatusInfo extends BuildIdentity {
  mode: 'broker' | 'direct'
  pid: number
  clientCount: number
  visibleClientCount: number
  signedIn: boolean
  wsState: string
  eventCursor: number
  eventEpoch: string
  startedAt: string
}

export interface ToolEnvelopeOk<T = unknown> {
  ok: true
  data: T
}

export interface ToolEnvelopeErr {
  ok: false
  error: string
  code?: string
  retryAfterMs?: number
}

export type ToolEnvelope<T = unknown> = ToolEnvelopeOk<T> | ToolEnvelopeErr

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id: string | number
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcNotification {
  jsonrpc: '2.0'
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcSuccess {
  jsonrpc: '2.0'
  id: string | number
  result: unknown
}

export interface JsonRpcError {
  jsonrpc: '2.0'
  id: string | number | null
  error: {
    code: number
    message: string
    data?: unknown
  }
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcSuccess | JsonRpcError
