import { useSyncExternalStore } from "react";

let currentSec = 0;
let rafId = 0;
let pendingExternalSeek: { target: number; at: number } | null = null;
const listeners = new Set<() => void>();

type MasterClockReader = {
  id: string;
  priority: number;
  read: () => { time: number; buffering: boolean } | null;
};

const clockReaders = new Map<string, MasterClockReader>();

function flushListeners(): void {
  rafId = 0;
  listeners.forEach((fn) => fn());
}

export function getPlayhead(): number {
  return currentSec;
}

export function setPlayhead(nextSec: number, fromClock = false): void {
  const safe = Math.max(0, Number.isFinite(nextSec) ? nextSec : 0);
  if (!fromClock && Math.abs(safe - currentSec) >= 0.05) {
    pendingExternalSeek = {
      target: safe,
      at: typeof performance !== "undefined" ? performance.now() : Date.now(),
    };
  }
  if (Math.abs(safe - currentSec) < 0.0005) return;
  currentSec = safe;
  if (rafId === 0) {
    rafId = requestAnimationFrame(flushListeners);
  }
}

export function getPendingExternalSeek(): { target: number; at: number } | null {
  return pendingExternalSeek;
}

export function clearPendingExternalSeek(): void {
  pendingExternalSeek = null;
}

export function registerMasterClock(
  id: string,
  priority: number,
  read: () => { time: number; buffering: boolean } | null
): () => void {
  clockReaders.set(id, { id, priority, read });
  return () => {
    const cur = clockReaders.get(id);
    if (cur && cur.read === read) clockReaders.delete(id);
  };
}

export function readMasterClock(): { time: number; buffering: boolean } | null {
  let best: MasterClockReader | null = null;
  let bestVal: { time: number; buffering: boolean } | null = null;
  for (const r of clockReaders.values()) {
    const val = r.read();
    if (!val || !Number.isFinite(val.time)) continue;
    if (!best || r.priority > best.priority) {
      best = r;
      bestVal = val;
    }
  }
  return bestVal;
}

export function subscribePlayhead(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePlayhead(): number {
  return useSyncExternalStore(subscribePlayhead, getPlayhead, getPlayhead);
}
