import { createCoworkHostAdapter, type ThemeMode } from './host-adapter.ts'

function detectInitialTheme(): ThemeMode {
  try {
    const param = new URLSearchParams(window.location.search).get('__codely_theme')
    if (param === 'dark' || param === 'light') return param
  } catch {
    // Ignore URL parsing errors.
  }
  const attr = document.documentElement.getAttribute('data-codely-theme')
    || document.documentElement.getAttribute('data-theme')
  if (attr === 'dark' || attr === 'light') return attr
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark'
  return 'light'
}

function applyThemeToDocument(theme: ThemeMode, variables?: Record<string, string>) {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.dataset.theme = theme
  root.style.colorScheme = theme
  if (variables) {
    for (const [name, value] of Object.entries(variables)) {
      if (name.startsWith('--') && typeof value === 'string') {
        root.style.setProperty(name, value)
      }
    }
  }
}

const adapter = createCoworkHostAdapter({
  target: window.parent,
  addMessageListener(listener) {
    const handler = (event: MessageEvent) => {
      if (event.source && event.source !== window.parent) return
      listener({ data: event.data, source: event.source })
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  },
  storage: (() => {
    try { return window.localStorage } catch { return null }
  })(),
  initialTheme: detectInitialTheme(),
  onThemeApplied: applyThemeToDocument,
  addExternalThemeListener(listener) {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ theme?: unknown } | string>).detail
      const next = typeof detail === 'string'
        ? detail
        : (detail && typeof detail === 'object' ? detail.theme : undefined)
          ?? document.documentElement.getAttribute('data-codely-theme')
      if (next === 'dark' || next === 'light') listener(next)
    }
    window.addEventListener('codely:theme', handler)
    return () => window.removeEventListener('codely:theme', handler)
  },
  initialDocumentVisible: document.visibilityState !== 'hidden',
  addVisibilityListener(listener) {
    const onVis = () => listener(document.visibilityState !== 'hidden')
    const onHide = () => listener(false)
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('pagehide', onHide)
    window.addEventListener('beforeunload', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('beforeunload', onHide)
    }
  },
})

window.orca = adapter.orca
Object.defineProperty(window, '__puresoftCoworkHost', {
  value: Object.freeze({
    getDiagnostics: () => adapter.getDiagnostics(),
    getTheme: () => adapter.getTheme(),
    getBrokerInfo: () => adapter.getBrokerInfo(),
    probePush: () => adapter.probePush(),
  }),
  enumerable: false,
  configurable: false,
})
