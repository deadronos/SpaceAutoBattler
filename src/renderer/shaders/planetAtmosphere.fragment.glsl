
        uniform vec3 uAtmosphereColor;
        uniform float uAtmosphereStrength;
        uniform float uAtmosphereFalloff;
        uniform vec3 uLightDir;

        varying vec3 vWorldNormal;
        varying vec3 vWorldPosition;

        void main() {
          // Discard back-facing shell fragments to prevent double-sided overlap
          // and 24-bit depth z-fighting against the planet sphere.
          if (!gl_FrontFacing) {
            discard;
          }

          vec3 normal = normalize(vWorldNormal);
          vec3 viewDir = normalize(cameraPosition - vWorldPosition);
          // Star sits at -uLightDir * distance, so lightDir points toward the star.
          vec3 lightDir = normalize(-uLightDir);

          // Smooth Fresnel limb term that peaks cleanly near the horizon and
          // softens at the extreme outer shell silhouette to avoid hard rings.
          float ndotv = clamp(dot(normal, viewDir), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, uAtmosphereFalloff) * smoothstep(0.0, 0.22, ndotv);

          // Forward scattering: star-facing hemisphere glows brightest with a
          // subtle twilight wrap across the terminator into the night side.
          float forwardScatter = max(dot(normal, lightDir), 0.0);
          float twilight = smoothstep(-0.22, 0.35, dot(normal, lightDir)) * 0.25;
          float scatter = clamp(forwardScatter + twilight, 0.0, 1.0);

          float intensity = fresnel * scatter * uAtmosphereStrength;
          gl_FragColor = vec4(uAtmosphereColor * intensity, intensity);
        }
