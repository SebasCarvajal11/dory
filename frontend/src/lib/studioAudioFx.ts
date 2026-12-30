import type { StudioClip } from "../types/studio";

export interface AudioFxConfig {
  voiceEq: StudioClip["voiceEq"];
  voiceEffect: StudioClip["voiceEffect"];
  enhanceVoice: boolean;
  normalizeLufs: boolean;
  isSpeech: boolean;
}

interface PitchTapSet {
  modA: AudioBufferSourceNode;
  modB: AudioBufferSourceNode;
  envA: AudioBufferSourceNode;
  envB: AudioBufferSourceNode;
}

interface FullFxChain {
  hp: BiquadFilterNode;
  eqLow: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  fxHp: BiquadFilterNode;
  fxLp: BiquadFilterNode;
  fxMid: BiquadFilterNode;
  pitchDry: GainNode;
  pitchWet: GainNode;
  pitchDelayA: DelayNode;
  pitchDelayB: DelayNode;
  pitchWinA: GainNode;
  pitchWinB: GainNode;
  pitchMode: "none" | "deep" | "high";
  pitchTaps: PitchTapSet | null;
  comp: DynamicsCompressorNode;
  delay: DelayNode;
  feedback: GainNode;
  wet: GainNode;
}

interface MediaAudioGraph {
  src: MediaElementAudioSourceNode;
  gain: GainNode;
  fx: FullFxChain | null;
  // Last applied parameter snapshot to avoid redundant setTargetAtTime calls per frame
  lastMuted: boolean | null;
  lastGain: number;
  lastHpFreq: number;
  lastEqKey: string;
  lastFxKey: string;
  lastEchoOn: boolean | null;
  lastUseComp: boolean | null;
}

function stopPitchTaps(chain: FullFxChain) {
  if (!chain.pitchTaps) return;
  for (const node of [chain.pitchTaps.modA, chain.pitchTaps.modB, chain.pitchTaps.envA, chain.pitchTaps.envB]) {
    try { node.stop(); } catch { /* already stopped */ }
    try { node.disconnect(); } catch { /* already disconnected */ }
  }
  chain.pitchTaps = null;
}

function buildLoopingRampBuffer(
  ctx: AudioContext,
  cycleSec: number,
  phaseOffset: number,
  fn: (phase: number) => number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(256, Math.round(sr * cycleSec));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const p = (i / len + phaseOffset) % 1;
    data[i] = fn(p);
  }
  return buf;
}

function updatePitchShifter(
  ctx: AudioContext,
  chain: FullFxChain,
  mode: "none" | "deep" | "high",
  now: number
) {
  if (chain.pitchMode === mode) return;
  stopPitchTaps(chain);
  chain.pitchMode = mode;
  if (mode === "deep" || mode === "high") {
    // Exact time-domain pitch shift via 2-tap modulated DelayNode with Hann crossfade:
    // d(delay)/dt = 1 - ratio  =>  read rate = ratio (0.80x deep, 1.25x high)
    const ratio = mode === "deep" ? 0.8 : 1.25;
    const winSec = 0.08;
    const minDelay = 0.005;
    const slope = 1 - ratio;
    const cycleSec = winSec / Math.abs(slope);

    const makeMod = (phaseOffset: number) => {
      const s = ctx.createBufferSource();
      s.buffer = buildLoopingRampBuffer(ctx, cycleSec, phaseOffset, (p) =>
        slope > 0 ? minDelay + p * winSec : minDelay + (1 - p) * winSec
      );
      s.loop = true;
      return s;
    };
    const makeEnv = (phaseOffset: number) => {
      const s = ctx.createBufferSource();
      // Hann window: two taps offset by 0.5 sum to constant 1.0 and hit 0 at wrap point
      s.buffer = buildLoopingRampBuffer(ctx, cycleSec, phaseOffset, (p) =>
        0.5 * (1 - Math.cos(2 * Math.PI * p))
      );
      s.loop = true;
      return s;
    };

    const modA = makeMod(0);
    const modB = makeMod(0.5);
    const envA = makeEnv(0);
    const envB = makeEnv(0.5);

    chain.pitchDelayA.delayTime.setValueAtTime(0, now);
    chain.pitchDelayB.delayTime.setValueAtTime(0, now);
    chain.pitchWinA.gain.setValueAtTime(0, now);
    chain.pitchWinB.gain.setValueAtTime(0, now);

    modA.connect(chain.pitchDelayA.delayTime);
    modB.connect(chain.pitchDelayB.delayTime);
    envA.connect(chain.pitchWinA.gain);
    envB.connect(chain.pitchWinB.gain);

    modA.start(now);
    modB.start(now);
    envA.start(now);
    envB.start(now);
    chain.pitchTaps = { modA, modB, envA, envB };
  }

  const active = mode === "deep" || mode === "high";
  chain.pitchDry.gain.setTargetAtTime(active ? 0 : 1, now, 0.02);
  chain.pitchWet.gain.setTargetAtTime(active ? 1 : 0, now, 0.02);
}

let sharedCtx: AudioContext | null = null;
let sharedLimiter: DynamicsCompressorNode | null = null;
let resumeHookInstalled = false;
const graphs = new WeakMap<HTMLMediaElement, MediaAudioGraph>();

function installResumeHook() {
  if (resumeHookInstalled || typeof window === "undefined") return;
  resumeHookInstalled = true;
  const resume = () => {
    if (sharedCtx && sharedCtx.state === "suspended") {
      void sharedCtx.resume().catch(() => {});
    }
  };
  window.addEventListener("pointerdown", resume, { passive: true });
  window.addEventListener("keydown", resume, { passive: true });
}

function getSharedLimiter(ctx: AudioContext): DynamicsCompressorNode {
  if (!sharedLimiter) {
    sharedLimiter = ctx.createDynamicsCompressor();
    sharedLimiter.threshold.value = -1.5;
    sharedLimiter.knee.value = 3;
    sharedLimiter.ratio.value = 12;
    sharedLimiter.attack.value = 0.003;
    sharedLimiter.release.value = 0.08;
    sharedLimiter.connect(ctx.destination);
  }
  return sharedLimiter;
}

function getAudioContext(): AudioContext | null {
  try {
    installResumeHook();
    if (!sharedCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      sharedCtx = new Ctx();
    }
    if (sharedCtx.state === "suspended") void sharedCtx.resume().catch(() => {});
    return sharedCtx;
  } catch {
    return null;
  }
}

function attachFullFxChain(g: MediaAudioGraph, ctx: AudioContext): FullFxChain {
  if (g.fx) return g.fx;
  // Rewire lightweight `src -> gain -> destination` into the full FX chain once
  try { g.src.disconnect(g.gain); } catch { /* ignore */ }
  try { g.gain.disconnect(ctx.destination); } catch { /* ignore */ }

  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 10;
  const eqLow = ctx.createBiquadFilter();
  eqLow.type = "peaking";
  eqLow.gain.value = 0;
  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = "peaking";
  eqHigh.gain.value = 0;
  const fxHp = ctx.createBiquadFilter();
  fxHp.type = "highpass";
  fxHp.frequency.value = 10;
  const fxLp = ctx.createBiquadFilter();
  fxLp.type = "lowpass";
  fxLp.frequency.value = 20000;
  const fxMid = ctx.createBiquadFilter();
  fxMid.type = "peaking";
  fxMid.gain.value = 0;
  const pitchDry = ctx.createGain();
  pitchDry.gain.value = 1;
  const pitchWet = ctx.createGain();
  pitchWet.gain.value = 0;
  const pitchDelayA = ctx.createDelay(0.25);
  const pitchDelayB = ctx.createDelay(0.25);
  const pitchWinA = ctx.createGain();
  pitchWinA.gain.value = 0;
  const pitchWinB = ctx.createGain();
  pitchWinB.gain.value = 0;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = 0;
  comp.ratio.value = 1;
  comp.attack.value = 0.015;
  comp.release.value = 0.18;
  const delay = ctx.createDelay(0.5);
  delay.delayTime.value = 0.18;
  const feedback = ctx.createGain();
  feedback.gain.value = 0;
  const wet = ctx.createGain();
  wet.gain.value = 0;

  g.src.connect(hp);
  hp.connect(eqLow);
  eqLow.connect(eqHigh);
  eqHigh.connect(fxHp);
  fxHp.connect(fxLp);
  fxLp.connect(fxMid);
  fxMid.connect(pitchDry);
  pitchDry.connect(comp);
  fxMid.connect(pitchDelayA);
  pitchDelayA.connect(pitchWinA);
  pitchWinA.connect(pitchWet);
  fxMid.connect(pitchDelayB);
  pitchDelayB.connect(pitchWinB);
  pitchWinB.connect(pitchWet);
  pitchWet.connect(comp);
  comp.connect(g.gain);

  comp.connect(delay);
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(wet);
  wet.connect(g.gain);

  g.gain.connect(getSharedLimiter(ctx));

  const chain: FullFxChain = {
    hp, eqLow, eqHigh, fxHp, fxLp, fxMid,
    pitchDry, pitchWet, pitchDelayA, pitchDelayB, pitchWinA, pitchWinB,
    pitchMode: "none", pitchTaps: null,
    comp, delay, feedback, wet,
  };
  g.fx = chain;
  // Reset cached FX state so all parameters are initialized on first pass
  g.lastHpFreq = -1;
  g.lastEqKey = "";
  g.lastFxKey = "";
  g.lastEchoOn = null;
  g.lastUseComp = null;
  return chain;
}

function ensureSimpleGraph(el: HTMLMediaElement, ctx: AudioContext): MediaAudioGraph | null {
  const existing = graphs.get(el);
  if (existing) return existing;
  try {
    const src = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    gain.gain.value = 1;
    src.connect(gain);
    gain.connect(ctx.destination);
    const g: MediaAudioGraph = {
      src,
      gain,
      fx: null,
      lastMuted: null,
      lastGain: -1,
      lastHpFreq: -1,
      lastEqKey: "",
      lastFxKey: "",
      lastEchoOn: null,
      lastUseComp: null,
    };
    graphs.set(el, g);
    return g;
  } catch {
    return null;
  }
}

function ensureGraph(el: HTMLMediaElement, ctx: AudioContext, requireFullFx: boolean): MediaAudioGraph | null {
  const g = ensureSimpleGraph(el, ctx);
  if (!g) return null;
  if (requireFullFx && !g.fx) {
    attachFullFxChain(g, ctx);
  }
  return g;
}

function needsAudioGraph(gain: number, fx: AudioFxConfig): boolean {
  return (
    gain > 1.001 ||
    fx.voiceEq !== "none" ||
    fx.voiceEffect !== "none" ||
    (fx.enhanceVoice && fx.isSpeech) ||
    fx.normalizeLufs
  );
}

export function disposeStudioAudioFx(el: HTMLMediaElement | null | undefined) {
  if (!el) return;
  const g = graphs.get(el);
  if (!g) return;
  // Never disconnect g.src or delete from `graphs`: Web Audio only allows
  // one createMediaElementSource(el) per HTMLMediaElement lifetime, so
  // disconnecting leaves the element permanently silent on reuse/StrictMode.
  // Because `graphs` is a WeakMap, GC collects it when the DOM node goes away.
  if (g.fx) {
    stopPitchTaps(g.fx);
    g.fx.pitchMode = "none";
  }
  g.lastMuted = true;
  g.lastGain = 0;
  g.lastEchoOn = false;
  if (sharedCtx) {
    const now = sharedCtx.currentTime;
    try {
      if (g.fx) {
        g.fx.feedback.gain.cancelScheduledValues(now);
        g.fx.wet.gain.cancelScheduledValues(now);
        g.fx.feedback.gain.setValueAtTime(0, now);
        g.fx.wet.gain.setValueAtTime(0, now);
      }
      g.gain.gain.cancelScheduledValues(now);
      g.gain.gain.setValueAtTime(0, now);
    } catch { /* context may already be closed */ }
  }
}

function isIosWebKit(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function applyStudioAudioFx(
  el: HTMLMediaElement,
  targetGain: number,
  muted: boolean,
  fx: AudioFxConfig
) {
  if (muted || targetGain <= 0.001) {
    const existing = graphs.get(el);
    if (existing && sharedCtx) {
      el.muted = false;
      if (existing.lastMuted !== true) {
        existing.lastMuted = true;
        existing.lastGain = 0;
        const now = sharedCtx.currentTime;
        existing.gain.gain.setTargetAtTime(0, now, 0.025);
        if (existing.fx) {
          existing.fx.feedback.gain.setTargetAtTime(0, now, 0.02);
          existing.fx.wet.gain.setTargetAtTime(0, now, 0.02);
          existing.lastEchoOn = false;
          if (existing.fx.pitchMode !== "none") {
            stopPitchTaps(existing.fx);
            existing.fx.pitchMode = "none";
            existing.fx.pitchDry.gain.setTargetAtTime(1, now, 0.02);
            existing.fx.pitchWet.gain.setTargetAtTime(0, now, 0.02);
          }
        }
      }
    } else {
      el.muted = true;
      el.volume = 0;
    }
    return;
  }

  el.muted = false;
  const requireFullFx = needsAudioGraph(targetGain, fx);
  // On iOS WebKit HTMLMediaElement.volume is read-only; use a lightweight 2-node gain-only graph
  // when no EQ/FX/compression/boost is active instead of allocating the full 12+ node chain.
  const iosNeedsSimpleGain = isIosWebKit() && Math.abs(targetGain - 1) > 0.01;
  if (!graphs.has(el) && !requireFullFx && !iosNeedsSimpleGain) {
    el.volume = Math.max(0, Math.min(1, targetGain));
    return;
  }

  const ctx = getAudioContext();
  if (!ctx) {
    el.volume = Math.max(0, Math.min(1, targetGain));
    return;
  }
  const g = ensureGraph(el, ctx, requireFullFx);
  if (!g) {
    el.volume = Math.max(0, Math.min(1, targetGain));
    return;
  }

  const now = ctx.currentTime;
  el.volume = 1;
  g.lastMuted = false;

  const chain = g.fx;
  if (chain) {
    // Highpass cleanup (enhanceVoice / EQ)
    const hpFreq =
      fx.voiceEq === "clarity" ? 100
        : fx.voiceEq === "podcast" || fx.voiceEq === "broadcast" ? 85
          : fx.voiceEq === "natural" ? 75
            : fx.enhanceVoice && fx.isSpeech ? 80 : 10;
    if (g.lastHpFreq !== hpFreq) {
      g.lastHpFreq = hpFreq;
      chain.hp.frequency.setTargetAtTime(hpFreq, now, 0.02);
    }

    // Voice EQ bands matching FFmpeg studio_filters.rs (smooth parameter ramps)
    const eqKey = fx.voiceEq || "none";
    if (g.lastEqKey !== eqKey) {
      g.lastEqKey = eqKey;
      if (eqKey === "natural") {
        chain.eqLow.frequency.setTargetAtTime(220, now, 0.02); chain.eqLow.Q.setTargetAtTime(1.0, now, 0.02); chain.eqLow.gain.setTargetAtTime(-1.5, now, 0.02);
        chain.eqHigh.frequency.setTargetAtTime(3200, now, 0.02); chain.eqHigh.Q.setTargetAtTime(1.0, now, 0.02); chain.eqHigh.gain.setTargetAtTime(1.5, now, 0.02);
      } else if (eqKey === "podcast") {
        chain.eqLow.frequency.setTargetAtTime(160, now, 0.02); chain.eqLow.Q.setTargetAtTime(1.2, now, 0.02); chain.eqLow.gain.setTargetAtTime(3.0, now, 0.02);
        chain.eqHigh.frequency.setTargetAtTime(3500, now, 0.02); chain.eqHigh.Q.setTargetAtTime(1.0, now, 0.02); chain.eqHigh.gain.setTargetAtTime(2.5, now, 0.02);
      } else if (eqKey === "clarity") {
        chain.eqLow.frequency.setTargetAtTime(280, now, 0.02); chain.eqLow.Q.setTargetAtTime(1.0, now, 0.02); chain.eqLow.gain.setTargetAtTime(-2.5, now, 0.02);
        chain.eqHigh.frequency.setTargetAtTime(4200, now, 0.02); chain.eqHigh.Q.setTargetAtTime(1.0, now, 0.02); chain.eqHigh.gain.setTargetAtTime(3.5, now, 0.02);
      } else if (eqKey === "broadcast") {
        chain.eqLow.frequency.setTargetAtTime(180, now, 0.02); chain.eqLow.Q.setTargetAtTime(1.0, now, 0.02); chain.eqLow.gain.setTargetAtTime(2.5, now, 0.02);
        chain.eqHigh.frequency.setTargetAtTime(3600, now, 0.02); chain.eqHigh.Q.setTargetAtTime(1.0, now, 0.02); chain.eqHigh.gain.setTargetAtTime(3.0, now, 0.02);
      } else {
        chain.eqLow.gain.setTargetAtTime(0, now, 0.02);
        chain.eqHigh.gain.setTargetAtTime(0, now, 0.02);
      }
    }

    // Voice FX matching FFmpeg studio_filters.rs
    const fxKey = fx.voiceEffect || "none";
    if (g.lastFxKey !== fxKey) {
      g.lastFxKey = fxKey;
      chain.fxHp.frequency.setTargetAtTime(fxKey === "radio" ? 320 : fxKey === "phone" ? 450 : 10, now, 0.02);
      chain.fxLp.frequency.setTargetAtTime(fxKey === "radio" ? 3200 : fxKey === "phone" ? 2800 : 20000, now, 0.02);
      if (fxKey === "phone") {
        chain.fxMid.frequency.setTargetAtTime(1200, now, 0.02); chain.fxMid.Q.setTargetAtTime(1.4, now, 0.02); chain.fxMid.gain.setTargetAtTime(4, now, 0.02);
      } else {
        chain.fxMid.gain.setTargetAtTime(0, now, 0.02);
      }
    }

    // Real-time pitch shifter for deep (0.80x) / high (1.25x)
    const nextPitch: "none" | "deep" | "high" =
      fx.voiceEffect === "deep" ? "deep" : fx.voiceEffect === "high" ? "high" : "none";
    updatePitchShifter(ctx, chain, nextPitch, now);

    // Echo (aligned closer to FFmpeg aecho=0.8:0.85:180:0.32 wet/dry decay balance)
    const echoOn = fx.voiceEffect === "echo";
    if (g.lastEchoOn !== echoOn) {
      g.lastEchoOn = echoOn;
      chain.feedback.gain.setTargetAtTime(echoOn ? 0.32 : 0, now, 0.02);
      chain.wet.gain.setTargetAtTime(echoOn ? 0.34 : 0, now, 0.02);
    }

    // Dynamics compression for Podcast / Broadcast / Clarity / Radio / LUFS Normalize
    const useComp =
      fx.normalizeLufs ||
      fx.voiceEq === "podcast" ||
      fx.voiceEq === "broadcast" ||
      fx.voiceEq === "clarity" ||
      fx.voiceEffect === "radio";
    if (g.lastUseComp !== useComp) {
      g.lastUseComp = useComp;
      chain.comp.threshold.setTargetAtTime(useComp ? -18 : 0, now, 0.02);
      chain.comp.ratio.setTargetAtTime(useComp ? 4 : 1, now, 0.02);
      chain.comp.attack.setTargetAtTime(0.015, now, 0.01);
      chain.comp.release.setTargetAtTime(0.18, now, 0.02);
    }
  }

  const lufsBoost = fx.normalizeLufs ? 1.18 : 1.0;
  const finalGain = Math.min(2.5, Math.max(0, targetGain * lufsBoost));
  if (Math.abs(g.lastGain - finalGain) > 0.002) {
    g.lastGain = finalGain;
    const smoothTime = 0.06; // smooth attack/release for ducking with zero clicks
    g.gain.gain.setTargetAtTime(finalGain, now, smoothTime);
  }
}
