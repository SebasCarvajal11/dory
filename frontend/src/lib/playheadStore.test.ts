import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPendingExternalSeek,
  getPendingExternalSeek,
  getPlayhead,
  readMasterClock,
  registerMasterClock,
  setPlayhead,
} from "./playheadStore";

describe("playheadStore", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    setPlayhead(0, true);
    clearPendingExternalSeek();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("tracks external seeks >= 0.05s and ignores clock updates", () => {
    setPlayhead(2.0, true);
    expect(getPlayhead()).toBe(2.0);
    expect(getPendingExternalSeek()).toBeNull();

    // Small external nudge (<0.05s) does not arm seek guard
    setPlayhead(2.03);
    expect(getPendingExternalSeek()).toBeNull();

    // User click / loop wrap (>=0.05s) arms seek guard
    setPlayhead(8.5);
    expect(getPlayhead()).toBe(8.5);
    expect(getPendingExternalSeek()?.target).toBe(8.5);

    // Clock tick does not overwrite pending external seek
    setPlayhead(8.52, true);
    expect(getPendingExternalSeek()?.target).toBe(8.5);

    clearPendingExternalSeek();
    expect(getPendingExternalSeek()).toBeNull();
  });

  it("clamps negative and non-finite playhead values to 0", () => {
    setPlayhead(4.0, true);
    setPlayhead(-3);
    expect(getPlayhead()).toBe(0);
    expect(getPendingExternalSeek()?.target).toBe(0);

    clearPendingExternalSeek();
    setPlayhead(Number.NaN, true);
    expect(getPlayhead()).toBe(0);
  });

  it("selects highest-priority active master clock including buffering state", () => {
    const offLow = registerMasterClock("music", 3, () => ({ time: 5.0, buffering: false }));
    const offHigh = registerMasterClock("v1", 10, () => ({ time: 2.0, buffering: true }));
    expect(readMasterClock()).toEqual({ time: 2.0, buffering: true });

    offHigh();
    expect(readMasterClock()).toEqual({ time: 5.0, buffering: false });
    offLow();
    expect(readMasterClock()).toBeNull();
  });
});
