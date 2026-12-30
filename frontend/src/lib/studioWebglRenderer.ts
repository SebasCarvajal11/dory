import { STUDIO_FRAG_SHADER, STUDIO_VERT_SHADER } from "./studioWebglShader";

export interface LutCubeAsset {
  size: number;
  data: number[];
  domainMin?: [number, number, number];
  domainMax?: [number, number, number];
}

/** Parses a .cube 3D LUT text file locally (mirrors backend studio_filters::load_lut_cube). */
export function parseLutCubeText(raw: string): LutCubeAsset | null {
  let size = 0;
  const data: number[] = [];
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const parseVec3 = (rest: string): [number, number, number] | null => {
    const parts = rest.trim().split(/\s+/);
    if (parts.length < 3) return null;
    const x = Number(parts[0]);
    const y = Number(parts[1]);
    const z = Number(parts[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    return [x, y, z];
  };
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("LUT_3D_SIZE")) {
      const n = Number(trimmed.slice("LUT_3D_SIZE".length).trim());
      if (!Number.isInteger(n) || n < 2 || n > 65) return null;
      size = n;
      continue;
    }
    if (trimmed.startsWith("DOMAIN_MIN")) {
      const v = parseVec3(trimmed.slice("DOMAIN_MIN".length));
      if (v) domainMin = v;
      continue;
    }
    if (trimmed.startsWith("DOMAIN_MAX")) {
      const v = parseVec3(trimmed.slice("DOMAIN_MAX".length));
      if (v) domainMax = v;
      continue;
    }
    if (trimmed.startsWith("TITLE") || trimmed.startsWith("LUT_1D_")) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 3) continue;
    const r = Number(parts[0]);
    const g = Number(parts[1]);
    const b = Number(parts[2]);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
    data.push(Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b)));
  }
  if (size === 0 || data.length !== size * size * size * 3) return null;
  for (let i = 0; i < 3; i++) {
    if (!Number.isFinite(domainMin[i]) || !Number.isFinite(domainMax[i]) || domainMax[i] <= domainMin[i]) {
      domainMin[i] = 0;
      domainMax[i] = 1;
    }
  }
  return { size, data, domainMin, domainMax };
}

export interface StudioFxUniforms {
  crop: [number, number, number, number];
  flipH: boolean;
  rotation: number;
  useBgMask: boolean;
  chromaOn: boolean;
  chromaRgb: [number, number, number];
  chromaSim: number;
  chromaBlend: number;
  maskType: 0 | 1 | 2 | 3;
  aspect: number;
  canvasAspect: number;
  fitMode: 0 | 1 | 2;
  lutAsset: LutCubeAsset | null;
  brightness: number;
  contrast: number;
  saturation: number;
  balMid: [number, number, number];
  balSh: [number, number, number];
  balHi: [number, number, number];
  sharpness: number;
  opacity: number;
  ignoreColor: boolean;
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function createTex(gl: WebGLRenderingContext): WebGLTexture | null {
  const t = gl.createTexture();
  if (!t) return null;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return t;
}

function sampleLutTrilinear(
  data: number[],
  n: number,
  rf: number,
  gf: number,
  bf: number
): [number, number, number] {
  const r = Math.max(0, Math.min(n - 1, rf));
  const g = Math.max(0, Math.min(n - 1, gf));
  const b = Math.max(0, Math.min(n - 1, bf));
  const r0 = Math.floor(r), r1 = Math.min(n - 1, r0 + 1), fr = r - r0;
  const g0 = Math.floor(g), g1 = Math.min(n - 1, g0 + 1), fg = g - g0;
  const b0 = Math.floor(b), b1 = Math.min(n - 1, b0 + 1), fb = b - b0;
  const at = (ri: number, gi: number, bi: number, ch: number) =>
    data[(bi * n * n + gi * n + ri) * 3 + ch] ?? 0;
  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const c000 = at(r0, g0, b0, ch), c100 = at(r1, g0, b0, ch);
    const c010 = at(r0, g1, b0, ch), c110 = at(r1, g1, b0, ch);
    const c001 = at(r0, g0, b1, ch), c101 = at(r1, g0, b1, ch);
    const c011 = at(r0, g1, b1, ch), c111 = at(r1, g1, b1, ch);
    const c00 = c000 + (c100 - c000) * fr;
    const c10 = c010 + (c110 - c010) * fr;
    const c01 = c001 + (c101 - c001) * fr;
    const c11 = c011 + (c111 - c011) * fr;
    const c0 = c00 + (c10 - c00) * fg;
    const c1 = c01 + (c11 - c01) * fg;
    out[ch] = c0 + (c1 - c0) * fb;
  }
  return out;
}

function packLutAtlas(lut: LutCubeAsset, maxTexSize: number): { bytes: Uint8Array; size: number } {
  const srcN = lut.size;
  const maxSafeN = Math.max(2, Math.floor(Math.sqrt(Math.max(16, maxTexSize))));
  // Downsample 65^3 (width 4225px > 4096 MAX_TEXTURE_SIZE) or larger LUTs cleanly to fit GPU limit
  const n = srcN * srcN > maxTexSize ? Math.min(33, maxSafeN) : srcN;
  const out = new Uint8Array(n * n * n * 4);
  if (n === srcN) {
    for (let b = 0; b < n; b++) {
      for (let g = 0; g < n; g++) {
        for (let r = 0; r < n; r++) {
          const srcIdx = (b * n * n + g * n + r) * 3;
          const dstX = b * n + r;
          const dstIdx = (g * n * n + dstX) * 4;
          out[dstIdx] = Math.round((lut.data[srcIdx] ?? 0) * 255);
          out[dstIdx + 1] = Math.round((lut.data[srcIdx + 1] ?? 0) * 255);
          out[dstIdx + 2] = Math.round((lut.data[srcIdx + 2] ?? 0) * 255);
          out[dstIdx + 3] = 255;
        }
      }
    }
  } else {
    const scale = (srcN - 1) / (n - 1);
    for (let b = 0; b < n; b++) {
      for (let g = 0; g < n; g++) {
        for (let r = 0; r < n; r++) {
          const [rv, gv, bv] = sampleLutTrilinear(lut.data, srcN, r * scale, g * scale, b * scale);
          const dstX = b * n + r;
          const dstIdx = (g * n * n + dstX) * 4;
          out[dstIdx] = Math.round(Math.max(0, Math.min(1, rv)) * 255);
          out[dstIdx + 1] = Math.round(Math.max(0, Math.min(1, gv)) * 255);
          out[dstIdx + 2] = Math.round(Math.max(0, Math.min(1, bv)) * 255);
          out[dstIdx + 3] = 255;
        }
      }
    }
  }
  return { bytes: out, size: n };
}

export function hexToRgbNorm(hex: string): [number, number, number] {
  const c = hex.trim().replace(/^#/, "");
  if (c.length !== 6) return [0, 1, 0];
  const r = parseInt(c.slice(0, 2), 16) / 255;
  const g = parseInt(c.slice(2, 4), 16) / 255;
  const b = parseInt(c.slice(4, 6), 16) / 255;
  return [
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 1,
    Number.isFinite(b) ? b : 0,
  ];
}

export class StudioWebglRenderer {
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private texMain: WebGLTexture;
  private texMask: WebGLTexture;
  private texLut: WebGLTexture;
  private buf: WebGLBuffer | null = null;
  private uploadedLut: LutCubeAsset | null = null;
  private uploadedLutSize = 2;
  private lastMainEl: HTMLVideoElement | HTMLImageElement | null = null;
  private lastMainKey = "";
  private lastMaskEl: HTMLVideoElement | HTMLImageElement | null = null;
  private lastMaskKey = "";
  private locs: Record<string, WebGLUniformLocation | null> = {};

  constructor(canvas: HTMLCanvasElement) {
    // A 2D fullscreen quad does not benefit from MSAA; disabling it saves fill-rate on integrated GPUs
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error("WebGL unavailable");
    const vs = compileShader(gl, gl.VERTEX_SHADER, STUDIO_VERT_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, STUDIO_FRAG_SHADER);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) throw new Error("WebGL shader init failed");
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("WebGL link failed");
    gl.detachShader(prog, vs);
    gl.detachShader(prog, fs);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.useProgram(prog);

    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    const aUv = gl.getAttribLocation(prog, "aUv");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

    const texMain = createTex(gl);
    const texMask = createTex(gl);
    const texLut = createTex(gl);
    if (!texMain || !texMask || !texLut) throw new Error("WebGL textures failed");
    gl.bindTexture(gl.TEXTURE_2D, texMask);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.bindTexture(gl.TEXTURE_2D, texLut);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

    this.gl = gl;
    this.prog = prog;
    this.buf = buf;
    this.texMain = texMain;
    this.texMask = texMask;
    this.texLut = texLut;

    for (const name of [
      "uTex", "uMask", "uLut", "uTexSize", "uCrop", "uFlipH", "uRotation", "uUseBgMask",
      "uChromaOn", "uChromaRgb", "uChromaSim", "uChromaBlend", "uMaskType", "uAspect",
      "uCanvasAspect", "uFitMode",
      "uLutOn", "uLutSize", "uLutDomainMin", "uLutDomainMax", "uBrightness", "uContrast", "uSaturation",
      "uBalMid", "uBalSh", "uBalHi", "uSharpness", "uOpacity", "uIgnoreColor",
    ]) {
      this.locs[name] = gl.getUniformLocation(prog, name);
    }
    gl.uniform1i(this.locs.uTex, 0);
    gl.uniform1i(this.locs.uMask, 1);
    gl.uniform1i(this.locs.uLut, 2);
  }

  draw(
    source: HTMLVideoElement | HTMLImageElement,
    maskSource: HTMLVideoElement | HTMLImageElement | null,
    srcW: number,
    srcH: number,
    u: StudioFxUniforms
  ) {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    gl.useProgram(this.prog);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const mainKey = source instanceof HTMLVideoElement
      ? `v:${source.currentSrc}|${source.currentTime.toFixed(4)}|${srcW}x${srcH}`
      : `i:${source.currentSrc}|${srcW}x${srcH}`;
    if (source !== this.lastMainEl || mainKey !== this.lastMainKey) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texMain);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      this.lastMainEl = source;
      this.lastMainKey = mainKey;
    }

    if (u.useBgMask && maskSource) {
      const maskKey = maskSource instanceof HTMLVideoElement
        ? `v:${maskSource.currentSrc}|${maskSource.currentTime.toFixed(4)}`
        : `i:${maskSource.currentSrc}`;
      if (maskSource !== this.lastMaskEl || maskKey !== this.lastMaskKey) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.texMask);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskSource);
        this.lastMaskEl = maskSource;
        this.lastMaskKey = maskKey;
      }
    }

    if (u.lutAsset && u.lutAsset !== this.uploadedLut) {
      const maxTex = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || 4096;
      const packed = packLutAtlas(u.lutAsset, maxTex);
      const n = packed.size;
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.texLut);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n * n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, packed.bytes);
      this.uploadedLut = u.lutAsset;
      this.uploadedLutSize = n;
    }

    gl.uniform2f(this.locs.uTexSize, Math.max(1, srcW), Math.max(1, srcH));
    gl.uniform4f(this.locs.uCrop, u.crop[0], u.crop[1], u.crop[2], u.crop[3]);
    gl.uniform1f(this.locs.uFlipH, u.flipH ? 1 : 0);
    gl.uniform1f(this.locs.uRotation, ((u.rotation % 360) + 360) % 360);
    gl.uniform1f(this.locs.uUseBgMask, u.useBgMask && maskSource ? 1 : 0);
    gl.uniform1f(this.locs.uChromaOn, u.chromaOn ? 1 : 0);
    gl.uniform3f(this.locs.uChromaRgb, u.chromaRgb[0], u.chromaRgb[1], u.chromaRgb[2]);
    gl.uniform1f(this.locs.uChromaSim, u.chromaSim);
    gl.uniform1f(this.locs.uChromaBlend, u.chromaBlend);
    gl.uniform1f(this.locs.uMaskType, u.maskType);
    gl.uniform1f(this.locs.uAspect, Math.max(0.05, u.aspect));
    gl.uniform1f(this.locs.uCanvasAspect, Math.max(0.05, u.canvasAspect));
    gl.uniform1f(this.locs.uFitMode, u.fitMode);
    const dMin = u.lutAsset?.domainMin ?? [0, 0, 0];
    const dMax = u.lutAsset?.domainMax ?? [1, 1, 1];
    gl.uniform1f(this.locs.uLutOn, u.lutAsset ? 1 : 0);
    gl.uniform1f(this.locs.uLutSize, u.lutAsset ? this.uploadedLutSize : 2);
    gl.uniform3f(this.locs.uLutDomainMin, dMin[0], dMin[1], dMin[2]);
    gl.uniform3f(this.locs.uLutDomainMax, dMax[0], dMax[1], dMax[2]);
    gl.uniform1f(this.locs.uBrightness, u.brightness);
    gl.uniform1f(this.locs.uContrast, u.contrast);
    gl.uniform1f(this.locs.uSaturation, u.saturation);
    gl.uniform3f(this.locs.uBalMid, u.balMid[0], u.balMid[1], u.balMid[2]);
    gl.uniform3f(this.locs.uBalSh, u.balSh[0], u.balSh[1], u.balSh[2]);
    gl.uniform3f(this.locs.uBalHi, u.balHi[0], u.balHi[1], u.balHi[2]);
    gl.uniform1f(this.locs.uSharpness, u.sharpness);
    gl.uniform1f(this.locs.uOpacity, u.opacity);
    gl.uniform1f(this.locs.uIgnoreColor, u.ignoreColor ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    const gl = this.gl;
    if (this.buf) gl.deleteBuffer(this.buf);
    gl.deleteTexture(this.texMain);
    gl.deleteTexture(this.texMask);
    gl.deleteTexture(this.texLut);
    gl.deleteProgram(this.prog);
    // Explicitly release the WebGL context slot so Chromium doesn't hit the ~8-16 active context limit
    try { gl.getExtension("WEBGL_lose_context")?.loseContext(); } catch { /* ignore */ }
  }
}
