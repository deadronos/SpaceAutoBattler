// Physically inspired, flicker-free Gas Giant surface shader.
// Combines the planet's cloud map (when loaded) with seamless 3D zonal cloud
// turbulence, Lommel-Seeliger limb darkening, warm sunset terminator scatter,
// and analytical ring-shadow projection onto the cloud tops.

#if defined(GL_FRAGMENT_PRECISION_HIGH)
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D uMap;
uniform float uHasMap;
uniform vec3 uFallbackColor;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform vec3 uAmbientColor;
uniform vec3 uAtmosphereColor;
uniform float uRingInnerRadius;
uniform float uRingOuterRadius;
uniform float uHasRings;
uniform mat4 uInvPlanetMatrix;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

// Sine-free 3D hash for stable, artifact-free zonal turbulence across GPUs.
float ggHash3(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float ggNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);

  float n000 = ggHash3(i + vec3(0.0, 0.0, 0.0));
  float n100 = ggHash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = ggHash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = ggHash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = ggHash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = ggHash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = ggHash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = ggHash3(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);

  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

float ggFbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  float freq = 1.0;
  for (int i = 0; i < 4; i++) {
    sum += amp * ggNoise3(p * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return sum;
}

// Analytical shadow cast by the planet's equatorial rings (in local XZ plane, y=0)
// onto the gas giant's cloud tops.
float computeRingShadow(vec3 localPos, vec3 localLightDir) {
  if (uHasRings < 0.5 || abs(localLightDir.y) < 1e-4) {
    return 1.0;
  }
  // Ray from surface point toward star: P(t) = localPos + t * localLightDir
  float t = -localPos.y / localLightDir.y;
  if (t <= 0.0) {
    return 1.0;
  }
  vec2 hitXZ = localPos.xz + localLightDir.xz * t;
  float dist = length(hitXZ);
  if (dist < uRingInnerRadius || dist > uRingOuterRadius) {
    return 1.0;
  }
  float r = clamp((dist - uRingInnerRadius) / max(uRingOuterRadius - uRingInnerRadius, 1e-4), 0.0, 1.0);
  // Match macroscopic C / B / Cassini / A optical depth from planetRing.fragment.glsl
  float cRing = smoothstep(0.0, 0.06, r) * 0.22;
  float bRing = smoothstep(0.20, 0.27, r) * smoothstep(0.64, 0.59, r) * 0.72;
  float aRing = smoothstep(0.69, 0.73, r) * smoothstep(0.99, 0.93, r) * 0.48;
  float opticalDepth = max(cRing, max(bRing, aRing));
  // Let sunlight pass cleanly through the Cassini Division!
  float cassiniClear = smoothstep(0.032, 0.044, abs(r - 0.66));
  opticalDepth *= mix(0.08, 1.0, cassiniClear);
  return 1.0 - opticalDepth * 0.78;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  // Star sits at -uLightDir * distance, so L points toward the star.
  vec3 L = normalize(-uLightDir);
  vec3 localDir = normalize(vLocalNormal);

  // Seamless 3D zonal banding + turbulent cloud eddies.
  float lat = localDir.y;
  float turb = ggFbm(vec3(localDir.x * 2.2, lat * 6.5, localDir.z * 2.2)) - 0.5;
  float warpedLat = lat + turb * 0.16;
  float bandWave = sin(warpedLat * 24.0) * 0.5 + 0.5;
  float fineBand = sin(warpedLat * 54.0 + turb * 4.0) * 0.5 + 0.5;

  // Rich Saturn/Jupiter-inspired gas-giant palette (ivory zones, ochre/amber belts, cool polar haze).
  vec3 colZone = vec3(0.90, 0.80, 0.64);
  vec3 colBelt = vec3(0.66, 0.43, 0.26);
  vec3 colDeepBelt = vec3(0.46, 0.27, 0.17);
  vec3 colPole = vec3(0.42, 0.44, 0.48);

  vec3 procAlbedo = mix(colBelt, colZone, smoothstep(0.2, 0.8, bandWave));
  procAlbedo = mix(procAlbedo, colDeepBelt, smoothstep(0.65, 0.95, fineBand) * 0.35);
  procAlbedo = mix(procAlbedo, colPole, smoothstep(0.72, 0.98, abs(lat)) * 0.55);

  vec3 albedo = procAlbedo;
  if (uHasMap > 0.5) {
    vec3 mapSample = texture2D(uMap, vUv).rgb;
    // Blend texture detail with procedural bands so the surface stays crisp and lively.
    albedo = mix(procAlbedo, mapSample * 1.15, 0.55);
  } else {
    albedo = mix(procAlbedo, uFallbackColor, 0.25);
  }

  // Lommel-Seeliger-inspired gas-giant diffuse scattering (brighter near limb than Lambertian,
  // realistic for thick planetary cloud decks) + soft terminator wrap.
  float ndotl = dot(N, L);
  float ndotv = max(dot(N, V), 0.001);
  float litMask = smoothstep(-0.14, 0.18, ndotl);
  float diffuse = max(ndotl, 0.0);
  float lommel = diffuse / max(diffuse + ndotv * 0.65, 0.25);
  float solarIllum = mix(diffuse, lommel, 0.45) * litMask;

  // Cast banded ring shadow onto the gas giant's sunlit cloud tops.
  vec3 localLightDir = normalize((uInvPlanetMatrix * vec4(L, 0.0)).xyz);
  float ringShadow = computeRingShadow(vLocalPos, localLightDir);
  solarIllum *= ringShadow;

  // Warm sunset scattering right along the terminator.
  float terminatorBand = exp(-pow((ndotl - 0.02) * 5.5, 2.0)) * ringShadow;
  vec3 sunsetTint = vec3(0.95, 0.42, 0.14) * terminatorBand * 0.32;

  // Subtle sunlit atmospheric Rayleigh limb haze integrated directly on the surface.
  float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), 3.2);
  float sunlitLimb = smoothstep(-0.20, 0.35, ndotl);
  vec3 surfaceHaze = uAtmosphereColor * fresnel * sunlitLimb * 0.42;

  // Deep-space cool ambient floor so the night side reads cleanly against stars.
  vec3 ambient = albedo * uAmbientColor * 0.16;
  vec3 direct = albedo * uLightColor * solarIllum * 1.18;

  vec3 finalColor = direct + ambient + sunsetTint + surfaceHaze;
  gl_FragColor = vec4(finalColor, 1.0);
}
