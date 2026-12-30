// Web bridge replacing Tauri window/event/file-protocol APIs.
// Connects directly to DORY's Rust Axum backend via HTTP Range URLs & SSE.

export type UnlistenFn = () => void;
export type EventCallback<T> = (event: { payload: T }) => void;

export interface SafeWindowHandle {
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<void>;
  close: () => Promise<void>;
  setProgressBar: (progressPct: number | null) => Promise<void>;
  onCloseRequested: (handler: (event: { preventDefault: () => void }) => void) => Promise<UnlistenFn>;
  onDragDropEvent: (
    handler: EventCallback<{
      type: string;
      paths?: string[];
      position?: { x: number; y: number };
    }>
  ) => Promise<UnlistenFn>;
}

interface HostWindowActions {
  minimize?: () => void;
  toggleMaximize?: () => void;
  close?: () => void;
}

let hostWindowActions: HostWindowActions = {};

export function registerHostWindowActions(actions: HostWindowActions) {
  hostWindowActions = actions;
}

export function isTauriRuntime(): boolean {
  return false;
}

export function getSafeWindow(): SafeWindowHandle {
  return {
    minimize: async () => {
      hostWindowActions.minimize?.();
    },
    toggleMaximize: async () => {
      hostWindowActions.toggleMaximize?.();
    },
    close: async () => {
      hostWindowActions.close?.();
    },
    setProgressBar: async () => {},
    onCloseRequested: async () => () => {},
    onDragDropEvent: async () => () => {},
  };
}

let sharedEventSource: EventSource | null = null;
let eventSourceInitPromise: Promise<EventSource | null> | null = null;
let sessionInitFn: (() => Promise<unknown>) | null = null;
let fallbackSessionPromise: Promise<unknown> | null = null;
const attachedEvents = new Set<string>();
const eventListeners = new Map<string, Set<EventCallback<unknown>>>();

export function registerSessionInitializer(fn: () => Promise<unknown>) {
  sessionInitFn = fn;
}

export function getApiBase(): string {
  if (typeof window === "undefined") return "";
  const p = window.location.pathname;
  return p === "/dory" || p.startsWith("/dory/") ? "/dory" : "";
}

function attachSseListener(es: EventSource, event: string) {
  if (attachedEvents.has(event)) return;
  attachedEvents.add(event);
  es.addEventListener(event, (e) => {
    const ls = eventListeners.get(event);
    if (!ls || ls.size === 0) return;
    let payload: unknown = (e as MessageEvent).data;
    try {
      payload = JSON.parse((e as MessageEvent).data);
    } catch {
      // leave raw
    }
    ls.forEach((cb) => cb({ payload }));
  });
}

async function ensureEventSource(): Promise<EventSource | null> {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return null;
  if (sharedEventSource) return sharedEventSource;
  if (!eventSourceInitPromise) {
    eventSourceInitPromise = (async () => {
      try {
        // Share the exact same singleton /api/session promise as api.ensureSession()
        // so fresh browsers never mint two competing dory_sid cookies concurrently.
        if (sessionInitFn) {
          await sessionInitFn();
        } else {
          if (!fallbackSessionPromise) {
            fallbackSessionPromise = fetch(`${getApiBase()}/api/session`, { credentials: "same-origin" }).catch((err) => {
              fallbackSessionPromise = null;
              throw err;
            });
          }
          await fallbackSessionPromise;
        }
      } catch {
        // Proceed anyway; EventSource may still retry
      }
      if (!sharedEventSource) {
        sharedEventSource = new EventSource(`${getApiBase()}/api/events`, {
          withCredentials: true,
        });
        attachSseListener(sharedEventSource, "dory-export-progress");
        for (const ev of eventListeners.keys()) {
          attachSseListener(sharedEventSource, ev);
        }
      }
      return sharedEventSource;
    })();
  }
  return eventSourceInitPromise;
}

export function safeListen<T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> {
  let set = eventListeners.get(event);
  if (!set) {
    set = new Set();
    eventListeners.set(event, set);
  }
  const wrapped = handler as EventCallback<unknown>;
  set.add(wrapped);
  void ensureEventSource().then((es) => {
    if (es) attachSseListener(es, event);
  });
  return Promise.resolve(() => {
    set?.delete(wrapped);
  });
}

export function safeConvertFileSrc(filePath: string): string {
  if (!filePath) return "";
  if (
    filePath.startsWith("http://") ||
    filePath.startsWith("https://") ||
    filePath.startsWith("blob:") ||
    filePath.startsWith("data:") ||
    filePath.startsWith("/dory/api/")
  ) {
    return filePath;
  }
  if (filePath.startsWith("/api/")) {
    return `${getApiBase()}${filePath}`;
  }
  return `${getApiBase()}/api/media/file?path=${encodeURIComponent(filePath)}`;
}

/** Same-origin blob:/data: URLs omit crossOrigin="anonymous" to avoid Safari/WebKit WebGL and AudioContext quirks. */
export function mediaCrossOrigin(url?: string | null): "anonymous" | undefined {
  if (!url) return "anonymous";
  if (url.startsWith("blob:") || url.startsWith("data:")) return undefined;
  return "anonymous";
}

export function getDownloadUrl(filePath: string): string {
  if (!filePath) return "";
  return `${getApiBase()}/api/media/file?path=${encodeURIComponent(filePath)}&download=true`;
}

export function triggerBrowserDownload(filePath: string, filename?: string): void {
  const url = getDownloadUrl(filePath);
  if (!url) return;
  const a = document.createElement("a");
  a.href = url;
  if (filename) a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
