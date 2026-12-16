// Physically inspired, moire-free planetary ice ring fragment shader.
// Uses fwidth()-based analytical Nyquist band-limiting on all radial harmonics
// and smooth 1D radial noise (no per-pixel world-position hash grain), plus
// Saturn-like C/B/Cassini/A/Encke structure and soft planetary shadowing.

#if defined(GL_FRAGMENT_PRECISION_HIGH)
precision highp float;
#else
precision mediump float;
#endif

uniform vec3 uColor;
uniform float uOpacity;
uniform float uInnerRadius;
uniform float uOuterRadius;
uniform float uFresnelStrength;
uniform float uBrightness;
uniform vec3 uTintColor;
uniform float uTintMix;
uniform float uBandFreq;
uniform float uBandStrength;
uniform float uBandNoiseScale;
uniform float uBandDarkness;
uniform vec3 uPlanetCenter;
uniform float uPlanetRadius;
uniform float uShadowStrength;
uniform float uPenumbra;
uniform vec3 uLightDir;

varying vec2 vUv;
varying float vRadius;
varying vec3 vNormal;
varying vec3 vPosView;
varying vec3 vWorldPos;

const float TAU = 6.28318530718;

// Sine-free 1D hash for smooth, artifact-free concentric ringlet noise.
float ringHash1(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

// Smooth 1D value noise along radial coordinate.
float ringNoise1D(float x) {
  float i = floor(x);
  float f = fract(x);
  float u = f * f * (3.0 - 2.0 * f);
  return mix(ringHash1(i), ringHash1(i + 1.0), u);
}

// Band-limited radial sine wave: automatically attenuates toward 0 as its
// screen-space frequency approaches Nyquist, preventing moire aliasing at all
// distances and grazing angles.
float filteredSine(float r, float dr, float freq, float phase) {
  float cyclesPerPixel = dr * freq;
  float aa = smoothstep(0.45, 0.08, cyclesPerPixel);
  return sin(r * freq * TAU + phase) * aa;
}

// Band-limited 1D radial noise octave.
float filteredNoise1D(float r, float dr, float freq) {
  float cellsPerPixel = dr * freq;
  float aa = smoothstep(0.55, 0.12, cellsPerPixel);
  return (ringNoise1D(r * freq) - 0.5) * 2.0 * aa;
}

// Anti-aliased gap cutout centered at `center` with half-width `halfWidth`.
float ringGap(float r, float dr, float center, float halfWidth, float floorDensity) {
  float edge = max(dr * 1.5, 0.004);
  float d = abs(r - center);
  float mask = smoothstep(halfWidth - edge, halfWidth + edge, d);
  return mix(floorDensity, 1.0, mask);
}

void main() {
  float r = clamp(vRadius, 0.0, 1.0);
  // Screen-space radial derivative for analytical anti-aliasing.
  float dr = max(fwidth(r), 1e-4);

  // Clean inner & outer radial edge fade.
  float innerEdge = smoothstep(0.0, max(0.035, dr * 2.0), r);
  float outerEdge = smoothstep(1.0, min(0.955, 1.0 - dr * 2.0), r);
  float edgeFade = innerEdge * outerEdge;

  // Saturn-inspired macroscopic ring zones:
  //   C-ring (0.00 - 0.24): dusky, translucent inner crepe ring
  //   B-ring (0.24 - 0.62): dense, bright main icy ring
  //   Cassini Division (0.62 - 0.70): prominent dark gap
  //   A-ring (0.70 - 0.96): crisp outer ring with narrow Encke gap at ~0.88
  float cRing = smoothstep(0.0, 0.06, r) * 0.26;
  float bRing = smoothstep(0.20, 0.27, r) * smoothstep(0.64, 0.59, r) * 0.88;
  float aRing = smoothstep(0.69, 0.73, r) * smoothstep(0.99, 0.93, r) * 0.62;
  float zoneDensity = max(cRing, max(bRing, aRing));

  // Carve Cassini Division and subtle Encke Gap with AA edges.
  float cassini = ringGap(r, dr, 0.66, 0.036, 0.06);
  float encke = ringGap(r, dr, 0.885, 0.009, 0.22);
  zoneDensity *= cassini * encke;

  // Multi-scale anti-aliased concentric ringlets (never exceeds Nyquist).
  float baseFreq = clamp(uBandFreq, 8.0, 90.0);
  float b1 = filteredSine(r, dr, baseFreq * 0.25, 0.4) * 0.38;
  float b2 = filteredSine(r, dr, baseFreq * 0.62, 1.9) * 0.28;
  float b3 = filteredSine(r, dr, baseFreq * 1.15, 3.7) * 0.18;
  float n1 = filteredNoise1D(r, dr, baseFreq * 0.45) * 0.30 * clamp(uBandNoiseScale, 0.0, 1.5);
  float n2 = filteredNoise1D(r, dr, baseFreq * 1.10) * 0.18 * clamp(uBandNoiseScale, 0.0, 1.5);

  float bandSignal = clamp(0.5 + (b1 + b2 + b3 + n1 + n2) * 0.5, 0.0, 1.0);
  float bandMod = mix(1.0, 1.0 - clamp(uBandDarkness, 0.0, 0.85), bandSignal * clamp(uBandStrength, 0.0, 1.0));

  float alpha = zoneDensity * mix(0.65, 1.0, bandMod) * edgeFade * uOpacity;
  if (alpha <= 0.003) {
    discard;
  }

  // Subtle icy color shift across zones: warmer dusty-ivory B-ring, cooler slate C/A-rings.
  vec3 baseColor = mix(uColor * uBrightness, uTintColor, clamp(uTintMix, 0.0, 1.0));
  vec3 warmIce = baseColor * vec3(1.08, 1.02, 0.94);
  vec3 coolIce = baseColor * vec3(0.86, 0.92, 1.02);
  float bZoneWeight = smoothstep(0.22, 0.30, r) * smoothstep(0.65, 0.58, r);
  vec3 ringAlbedo = mix(coolIce, warmIce, bZoneWeight);
  ringAlbedo *= mix(0.74, 1.12, bandMod);

  // Subtle solar phase-angle scattering & gentle grazing-angle icy sheen.
  vec3 L = normalize(-uLightDir);
  vec3 viewDir = normalize(-vPosView);
  vec3 n = normalize(vNormal);
  float ndotv = abs(dot(n, viewDir));
  float grazingSheen = pow(1.0 - ndotv, 2.5) * clamp(uFresnelStrength, 0.0, 2.0) * 0.18;
  ringAlbedo += ringAlbedo * grazingSheen;

  // Analytical planetary sphere shadow with smooth penumbra.
  vec3 toCenter = uPlanetCenter - vWorldPos;
  float t = dot(toCenter, L);
  float penumbraFactor = 0.0;
  float r2 = uPlanetRadius * uPlanetRadius;
  float d2 = dot(toCenter, toCenter) - t * t;
  if (t > 0.0) {
    if (d2 < r2) {
      penumbraFactor = 1.0;
    } else {
      float dist = sqrt(max(d2, 0.0));
      float distEdge = dist - uPlanetRadius;
      float penRad = max(uPenumbra * uPlanetRadius, 1e-4);
      penumbraFactor = smoothstep(penRad, 0.0, distEdge);
    }
  }
  float shadowFactor = mix(1.0, 1.0 - clamp(uShadowStrength, 0.0, 0.98), penumbraFactor);

  vec3 finalColor = ringAlbedo * shadowFactor;
  gl_FragColor = vec4(finalColor, clamp(alpha, 0.0, 0.95));
}
