export const STUDIO_VERT_SHADER = `
attribute vec2 aPos;
attribute vec2 aUv;
varying vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const STUDIO_FRAG_SHADER = `
precision mediump float;
varying vec2 vUv;

uniform sampler2D uTex;
uniform sampler2D uMask;
uniform sampler2D uLut;
uniform vec2 uTexSize;
uniform vec4 uCrop; // x, y, w, h in [0..1]
uniform float uFlipH;
uniform float uRotation; // 0, 90, 180, 270 degrees clockwise (matches FFmpeg transpose/hflip/vflip)
uniform float uUseBgMask;
uniform float uChromaOn;
uniform vec3 uChromaRgb;
uniform float uChromaSim;
uniform float uChromaBlend;
uniform float uMaskType; // 0=none, 1=circle, 2=rounded, 3=linear
uniform float uAspect; // rendered unrotated w / h
uniform float uCanvasAspect; // backing canvas w / h
uniform float uFitMode; // 0=stretch/exact, 1=contain, 2=cover
uniform float uLutOn;
uniform float uLutSize;
uniform vec3 uLutDomainMin;
uniform vec3 uLutDomainMax;
uniform float uBrightness;
uniform float uContrast;
uniform float uSaturation;
uniform vec3 uBalMid;
uniform vec3 uBalSh;
uniform vec3 uBalHi;
uniform float uSharpness;
uniform float uOpacity;
uniform float uIgnoreColor;

vec3 rgbToYuv(vec3 c) {
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  float u = dot(c, vec3(-0.168736, -0.331264, 0.5)) + 0.5;
  float v = dot(c, vec3(0.5, -0.418688, -0.081312)) + 0.5;
  return vec3(y, u, v);
}

vec3 sampleLut(vec3 c) {
  float n = uLutSize;
  vec3 span = max(uLutDomainMax - uLutDomainMin, vec3(0.0001));
  vec3 t = clamp((c - uLutDomainMin) / span, 0.0, 1.0);
  float slice = t.b * (n - 1.0);
  float s0 = floor(slice);
  float s1 = min(n - 1.0, s0 + 1.0);
  float frac = slice - s0;
  float u0 = (s0 * n + 0.5 + t.r * (n - 1.0)) / (n * n);
  float u1 = (s1 * n + 0.5 + t.r * (n - 1.0)) / (n * n);
  float v = (0.5 + t.g * (n - 1.0)) / n;
  return mix(texture2D(uLut, vec2(u0, v)).rgb, texture2D(uLut, vec2(u1, v)).rgb, frac);
}

float shapeAlpha(vec2 localUv) {
  if (uMaskType < 0.5) return 1.0;
  vec2 p = localUv - 0.5;
  if (uMaskType < 1.5) {
    vec2 q = vec2(p.x * max(1.0, uAspect), p.y * max(1.0, 1.0 / max(0.05, uAspect)));
    float r = 0.48 * min(max(1.0, uAspect), max(1.0, 1.0 / max(0.05, uAspect)));
    return step(length(q), r);
  }
  if (uMaskType < 2.5) {
    float s = min(uAspect, 1.0);
    vec2 b = vec2(0.5 * uAspect, 0.5);
    float rad = 0.16 * s;
    vec2 d = abs(vec2(p.x * uAspect, p.y)) - (b - vec2(rad));
    float dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - rad;
    return clamp(1.0 - dist * 160.0, 0.0, 1.0);
  }
  return clamp((1.0 - localUv.y) / 0.45, 0.0, 1.0);
}

void main() {
  vec2 fitUv = vUv;
  if (uFitMode > 0.5) {
    float sa = max(0.05, uAspect);
    float ca = max(0.05, uCanvasAspect);
    if (uFitMode < 1.5) {
      // contain
      if (sa > ca) fitUv.y = (vUv.y - 0.5) * (sa / ca) + 0.5;
      else fitUv.x = (vUv.x - 0.5) * (ca / sa) + 0.5;
      if (fitUv.x < 0.0 || fitUv.x > 1.0 || fitUv.y < 0.0 || fitUv.y > 1.0) {
        gl_FragColor = vec4(0.0);
        return;
      }
    } else {
      // cover
      if (sa > ca) fitUv.x = (vUv.x - 0.5) * (ca / sa) + 0.5;
      else fitUv.y = (vUv.y - 0.5) * (sa / ca) + 0.5;
    }
  }
  // Order strictly matches FFmpeg pipeline: crop -> hflip -> rotate -> chroma -> bgMask -> shapeMask -> color
  vec2 rotUv = fitUv;
  if (uRotation > 45.0 && uRotation < 135.0) {
    // 90 deg CW: inverse maps (x, y) -> (y, 1 - x)
    rotUv = vec2(fitUv.y, 1.0 - fitUv.x);
  } else if (uRotation > 135.0 && uRotation < 225.0) {
    // 180 deg
    rotUv = vec2(1.0 - fitUv.x, 1.0 - fitUv.y);
  } else if (uRotation > 225.0 && uRotation < 315.0) {
    // 270 deg CW: inverse maps (x, y) -> (1 - y, x)
    rotUv = vec2(1.0 - fitUv.y, fitUv.x);
  }
  vec2 localUv = rotUv;
  if (uFlipH > 0.5) localUv.x = 1.0 - localUv.x;
  vec2 srcUv = vec2(uCrop.x + localUv.x * uCrop.z, uCrop.y + localUv.y * uCrop.w);
  vec4 base = texture2D(uTex, srcUv);
  vec3 col = base.rgb;
  float alpha = base.a;

  if (uIgnoreColor < 0.5 && uSharpness > 0.05) {
    vec2 px = 1.0 / max(uTexSize, vec2(1.0));
    vec2 minUv = uCrop.xy;
    vec2 maxUv = uCrop.xy + uCrop.zw;
    vec3 blur = (
      texture2D(uTex, clamp(srcUv + vec2(px.x, 0.0), minUv, maxUv)).rgb +
      texture2D(uTex, clamp(srcUv - vec2(px.x, 0.0), minUv, maxUv)).rgb +
      texture2D(uTex, clamp(srcUv + vec2(0.0, px.y), minUv, maxUv)).rgb +
      texture2D(uTex, clamp(srcUv - vec2(0.0, px.y), minUv, maxUv)).rgb
    ) * 0.25;
    col = clamp(col + (col - blur) * (uSharpness * 1.1), 0.0, 1.0);
  }

  if (uChromaOn > 0.5) {
    vec3 yuv = rgbToYuv(col);
    vec3 keyYuv = rgbToYuv(uChromaRgb);
    float dist = distance(yuv.yz, keyYuv.yz);
    float aKey = uChromaBlend > 0.001
      ? smoothstep(uChromaSim * 1.02, uChromaSim + uChromaBlend, dist)
      : step(uChromaSim, dist);
    // Gentle edge despill to remove key-color halo on semi-transparent fringes
    if (aKey < 0.995) {
      float lumaK = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float spill = (1.0 - aKey) * 0.65;
      col = mix(col, vec3(lumaK), spill);
    }
    alpha *= aKey;
  }

  if (uUseBgMask > 0.5) {
    alpha *= texture2D(uMask, srcUv).r;
  }

  alpha *= shapeAlpha(fitUv);

  if (uIgnoreColor < 0.5) {
    if (uLutOn > 0.5) col = sampleLut(col);
    col = clamp((col - 0.5) * uContrast + 0.5 + uBrightness, 0.0, 1.0);
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = clamp(mix(vec3(luma), col, uSaturation), 0.0, 1.0);
    float shW = pow(clamp(1.0 - luma, 0.0, 1.0), 2.0);
    float hiW = pow(clamp(luma, 0.0, 1.0), 2.0);
    float midW = max(0.0, 1.0 - shW - hiW);
    col = clamp(col + uBalSh * shW + uBalMid * midW + uBalHi * hiW, 0.0, 1.0);
  }

  alpha *= uOpacity;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;
