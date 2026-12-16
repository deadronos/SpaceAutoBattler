varying vec2 vUv;
varying vec3 vLocalDir;
varying vec3 vViewNormal;
varying vec3 vViewDir;

void main() {
  vec3 localDir = normalize(position);
  vLocalDir = localDir;
  vUv = localDir.xy * 0.5 + 0.5;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewNormal = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
}
