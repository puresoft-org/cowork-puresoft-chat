// Minimal Orca host/worker/frame type surface reused by the vendored chat core.
declare module 'orca' {
  export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
  export interface StorageApi {
    get(key: string): Promise<JsonValue | undefined>
    set(key: string, value: JsonValue): Promise<void>
    delete(key: string): Promise<void>
  }
  export interface PluginRequests {}
  export interface PluginPanelEvents {}
  export type PluginRequestInput<K extends keyof PluginRequests> =
    PluginRequests[K] extends { input: infer I } ? I : undefined
  export type PluginRequestOutput<K extends keyof PluginRequests> =
    PluginRequests[K] extends { output: infer O } ? O : unknown
}

declare module 'orca/worker' {
  import type { JsonValue, PluginPanelEvents, PluginRequestInput, PluginRequestOutput, PluginRequests, StorageApi } from 'orca'
  export type { JsonValue }
  export interface OrcaWorkerApi {
    storage: StorageApi
    secrets: {
      get(key: string): Promise<string | undefined>
      set(key: string, value: string): Promise<void>
      delete(key: string): Promise<void>
    }
    settings: {
      get(key: string): Promise<JsonValue | undefined>
      onDidChange(listener: (event: { key: string }) => void): () => void
    }
    panels: {
      handle<K extends keyof PluginRequests>(
        name: K,
        handler: (input: PluginRequestInput<K>) => PluginRequestOutput<K> | Promise<PluginRequestOutput<K>>,
      ): void
      post<K extends keyof PluginPanelEvents>(panelId: K, event: PluginPanelEvents[K]): void
    }
    host: {
      call(method: 'workspace.readContext'): Promise<{ displayName?: string; branch?: string } | null>
    }
    log(message: string): void
  }
}

declare module 'orca/host' {
  import type { PluginPanelEvents, PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca'
  export interface PluginBridgeApi {
    request<K extends keyof PluginRequests>(
      method: K,
      ...args: PluginRequestInput<K> extends undefined
        ? [input?: undefined, options?: { timeoutMs?: number }]
        : [input: PluginRequestInput<K>, options?: { timeoutMs?: number }]
    ): Promise<PluginRequestOutput<K>>
    on<K extends keyof PluginPanelEvents>(
      panelId: K,
      listener: (event: PluginPanelEvents[K]) => void,
    ): () => void
  }
}

interface OrcaFrameWindow {
  plugin: import('orca/host').PluginBridgeApi
  storage: import('orca').StorageApi
  shell?: {
    openExternal(url: string): Promise<void>
  }
  on(event: 'theme', listener: (theme: { colorScheme: 'light' | 'dark' }) => void): () => void
}

interface Window {
  orca: OrcaFrameWindow
}
