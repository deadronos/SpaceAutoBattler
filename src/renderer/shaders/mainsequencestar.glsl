// Physically inspired, flicker-free 3D main-sequence star shader.
// Uses analytical spherical limb cosine (mu = dot(N, V)) and seamless 3D
// simplex convection granulation — no 2D polar singularities, no high-frequency
// aliasing shimmer, and no pow(0.0) / negative-base NaNs.

#if defined(GL_FRAGMENT_PRECISION_HIGH)
precision highp float;
#else
precision mediump float;
#endif

uniform float iTime;
uniform vec3 iResolution;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform float iCameraRoll;
uniform float iStarNorth;
uniform vec3 iViewAlignment;
uniform vec3 iHazeParams;
uniform vec4 iBoundaryFeather;
uniform float iDepthCoreRadius;

varying vec2 vUv;
varying vec3 vLocalDir;
varying vec3 vViewNormal;
varying vec3 vViewDir;

// Sine-free 3D hash (Dave Hoskins) for stable, artifact-free noise across GPUs.
float starHash3(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Smooth 3D value noise in [-1, 1] with zero trig/precision artifacts.
float starNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);

  float n000 = starHash3(i + vec3(0.0, 0.0, 0.0));
  float n100 = starHash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = starHash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = starHash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = starHash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = starHash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = starHash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = starHash3(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);

  float nxy0 = mix(nx00, nx10, u.y);
  float nxy1 = mix(nx01, nx11, u.y);

  return mix(nxy0, nxy1, u.z) * 2.0 - 1.0;
}

float starFbm(vec3 p) {
  float value = 0.0;
  float amp = 0.5;
  float freq = 2.4;
// Low-quality fallback reduces procedural octave count (2 vs 7). The loop
// bound must stay a compile-time constant for GLSL ES 1.00; the renderer injects
// `LOW_QUALITY` via the material's `defines` when the performance tier is low.
#ifdef LOW_QUALITY
  const int STAR_OCTAVES = 2;
#else
  const int STAR_OCTAVES = 7;
#endif
  for( int i=1; i<=STAR_OCTAVES; i++ ) {
    value += amp * starNoise3(p * freq);
    // Keep frequencies band-limited so distant disks never alias/flicker.
    freq *= 1.48;
    amp *= 0.52;
  }
  return value;
}

float boundaryFeather(float radial) {
  float disableStart = iBoundaryFeather.x;
  float disableFloor = iBoundaryFeather.z;
  if (disableStart >= 0.999 || disableFloor >= 0.999) {
    return 1.0;
  }
  float featherStart = clamp(iBoundaryFeather.x, 0.55, 0.999);
  float exponent = max(iBoundaryFeather.y, 0.5);
  float alphaFloor = clamp(iBoundaryFeather.z, 0.0, 1.0);
  float rimMix = smoothstep(featherStart, 1.0, clamp(radial, 0.0, 1.0));
  float t = pow(max(rimMix, 0.0), exponent);
  return clamp(mix(1.0, alphaFloor, t), 0.0, 1.0);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  // Analytical camera-facing cosine on the 3D sphere:
  // mu = 1.0 at exact disk center, 0.0 at silhouette rim.
  vec3 N = normalize(vViewNormal);
  vec3 V = normalize(vViewDir);
  float mu = clamp(dot(N, V), 0.0, 1.0);
  float radial = sqrt(max(1.0 - mu * mu, 0.0));

  // Seamless 3D surface direction for granulation & coronal streamers.
  vec3 dir3 = normalize(vLocalDir);
  float slowTime = iTime * 0.045;

  // Photosphere occupies the inner ~54% of the visual sphere radius; the outer
  // 46% is a continuous chromosphere + corona halo that fades cleanly to zero.
  float photoRadius = 0.54;
  float photoNorm = radial / photoRadius;
  float insidePhoto = 1.0 - smoothstep(photoRadius - 0.025, photoRadius + 0.025, radial);
  float photoMu = sqrt(max(1.0 - min(photoNorm * photoNorm, 1.0), 0.0));

  // Physically based solar limb darkening: bright incandescent center -> amber limb.
  float limbDark = 0.30 + 0.70 * pow(max(photoMu, 0.0001), 0.55);

  // Calm 3D convective granulation (domain-warped slightly for organic solar cells).
  vec3 drift = vec3(slowTime * 0.6, -slowTime * 0.35, slowTime * 0.25);
  float warp = starNoise3((dir3 + drift * 0.5) * 2.2) * 0.14;
  float gran = starFbm(dir3 + drift + vec3(warp));
  float granNorm = clamp(gran * 0.5 + 0.5, 0.0, 1.0);

  // Subtle darker convection lanes + bright faculae near the limb.
  float surfaceMod = mix(0.86, 1.14, smoothstep(0.22, 0.82, granNorm));
  float faculae = smoothstep(0.68, 0.92, granNorm) * (1.0 - photoMu) * 0.22;

  // Blackbody-inspired G-type solar palette (center white-gold -> mid yellow -> limb orange-red).
  vec3 colCore = vec3(1.0, 0.98, 0.90);
  vec3 colMid = vec3(1.0, 0.80, 0.38);
  vec3 colLimb = vec3(0.96, 0.38, 0.08);
  vec3 colCorona = vec3(1.0, 0.58, 0.16);

  vec3 photoColor = mix(colLimb, colMid, smoothstep(0.0, 0.52, photoMu));
  photoColor = mix(photoColor, colCore, smoothstep(0.38, 0.92, photoMu));
  photoColor *= (limbDark * surfaceMod + faculae) * 1.45;

  // Continuous chromosphere rim + soft exponential corona with gentle 3D streamers.
  float coronaDist = max(radial - photoRadius * 0.92, 0.0);
  float chromosphere = exp(-coronaDist * 16.0) * 0.72;
  float innerCorona = exp(-coronaDist * 6.5) * 0.58;
  float outerCorona = exp(-coronaDist * 3.0) * 0.24;

  // Smooth low-frequency coronal streamers (no high-frequency aliasing).
  float streamerNoise = starNoise3((dir3 * 1.2 + vec3(slowTime * 0.3, slowTime * 0.2, -slowTime * 0.25)) * 3.0);
  float streamers = mix(0.84, 1.16, clamp(streamerNoise * 0.5 + 0.5, 0.0, 1.0));

  float hazeStrength = clamp(iHazeParams.x, 0.0, 1.1);
  float outerFade = smoothstep(1.0, 0.58, radial);
  float coronaIntensity = (chromosphere + (innerCorona + outerCorona) * streamers * hazeStrength) * outerFade;
  vec3 coronaColor = mix(colCorona, colMid, clamp(chromosphere * 1.2, 0.0, 1.0)) * coronaIntensity;

  // Combine photosphere + corona smoothly; clamp HDR safely to prevent tone-mapper NaN/artifacts.
  float bFeather = boundaryFeather(radial);
  vec3 finalRgb = clamp((photoColor * insidePhoto + coronaColor) * bFeather, vec3(0.0), vec3(2.4));

  // Opaque photosphere core, smoothly translucent corona fading to 0 at sphere rim.
  float coreCutoff = iDepthCoreRadius > 0.0 ? min(iDepthCoreRadius, photoRadius) : photoRadius;
  float coreFade = smoothstep(coreCutoff + 0.025, coreCutoff - 0.025, radial);
  float coronaAlpha = clamp(coronaIntensity * 1.15 * bFeather, 0.0, 1.0);
  float finalAlpha = clamp(max(coreFade, coronaAlpha), 0.0, 1.0);

#ifdef DEPTH_PASS
  if (coreFade < 0.5) discard;
  fragColor = vec4(1.0, 1.0, 1.0, 1.0);
  return;
#endif

  if (finalAlpha <= 0.002) {
    discard;
  }

  // Premultiply RGB by alpha to match premultipliedAlpha=true material blending.
  fragColor = vec4(finalRgb * finalAlpha, finalAlpha);
}

void main() {
  vec4 color = vec4(0.0);
  mainImage(color, gl_FragCoord.xy);
  gl_FragColor = color;
}
