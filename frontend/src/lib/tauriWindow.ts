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
const eventListeners = new Map<string, Set<EventCallback<unknown>>>();

export function getApiBase(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.startsWith("/dory") ? "/dory" : "";
}

function ensureEventSource(): EventSource | null {
  if (typeof window === "undefined" || typeof EventSource === "undefined") return null;
  if (!sharedEventSource) {
    sharedEventSource = new EventSource(`${getApiBase()}/api/events`, {
      withCredentials: true,
    });
    sharedEventSource.addEventListener("aura-export-progress", (e) => {
      const listeners = eventListeners.get("aura-export-progress");
      if (!listeners || listeners.size === 0) return;
      let payload: unknown = (e as MessageEvent).data;
      try {
        payload = JSON.parse((e as MessageEvent).data);
      } catch {
        // leave raw
      }
      listeners.forEach((cb) => cb({ payload }));
    });
  }
  return sharedEventSource;
}

export function safeListen<T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> {
  const es = ensureEventSource();
  if (!es) return Promise.resolve(() => {});
  let set = eventListeners.get(event);
  if (!set) {
    set = new Set();
    eventListeners.set(event, set);
    if (event !== "aura-export-progress") {
      es.addEventListener(event, (e) => {
        const ls = eventListeners.get(event);
        if (!ls) return;
        let payload: unknown = (e as MessageEvent).data;
        try {
          payload = JSON.parse((e as MessageEvent).data);
        } catch {
          // leave raw
        }
        ls.forEach((cb) => cb({ payload }));
      });
    }
  }
  const wrapped = handler as EventCallback<unknown>;
  set.add(wrapped);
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
    filePath.startsWith("/dory/api/") ||
    filePath.startsWith("/api/")
  ) {
    return filePath;
  }
  return `${getApiBase()}/api/media/file?path=${encodeURIComponent(filePath)}`;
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
