
        uniform float uRimStrength;
        uniform vec3 uRimColor;
        varying vec3 vNormal;
        varying vec3 vViewPosition;
        void main() {
          if (!gl_FrontFacing) {
            discard;
          }
          vec3 normal = normalize(vNormal);
          vec3 viewDir = normalize(vViewPosition);
          float ndv = clamp(dot(normal, viewDir), 0.0, 1.0);
          float fresnel = pow(1.0 - ndv, 2.5) * smoothstep(0.0, 0.18, ndv);
          vec3 outColor = uRimColor * uRimStrength * fresnel;
          gl_FragColor = vec4(outColor, fresnel);
        }
      