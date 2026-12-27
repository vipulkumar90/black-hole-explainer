#version 300 es
// Paints the disk's fine structure once into a texture (see DiskMap.ts); the scene shader only looks it up.
// Across: the angle (repeats). Up: log of the radius from DISK_IN to DISK_OUT, so shapes keep their proportions.
// r: brightness, g: thickness, b: heat. The curves are applied here: averaging them later (mipmaps) keeps the brightness.
precision highp float;
uniform vec2 uSize;
out vec4 outColor;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// Smooth noise that repeats after `n` cells across.
float noise(vec2 p, float n) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = mod(i.x, n), b = mod(i.x + 1.0, n);
  return mix(mix(hash(vec2(a, i.y)), hash(vec2(b, i.y)), f.x), mix(hash(vec2(a, i.y + 1.0)), hash(vec2(b, i.y + 1.0)), f.x), f.y);
}
float layers(vec2 uv, float across, float up, float seed) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * noise(vec2(uv.x * across, uv.y * up + seed), across);
    across *= 2.0;
    up *= 2.1;
    a *= 0.56;
    seed += 17.3;
  }
  return s / 1.07;
}
// Thin bright lines where the noise passes its middle: threads of gas.
float threads(vec2 uv, float across, float up, float seed, float sharp) {
  return pow(1.0 - abs(2.0 * layers(uv, across, up, seed) - 1.0), sharp);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  // bend the pattern so that lanes wander, split and join instead of being plain rings
  vec2 bent = uv + vec2(0.10, 0.045) * (vec2(layers(uv, 4.0, 5.0, 3.0), layers(uv, 5.0, 6.0, 41.0)) - 0.5);
  float broad = layers(bent, 5.0, 9.0, 7.0);
  float fine = layers(bent, 14.0, 60.0, 61.0);
  float thread = threads(bent, 6.0, 22.0, 90.0, 9.0) * 0.8 + threads(bent, 12.0, 60.0, 130.0, 7.0) * 0.5;
  float lane = threads(uv + 1.6 * (bent - uv), 3.0, 9.0, 170.0, 12.0) * smoothstep(0.35, 0.6, layers(uv, 4.0, 4.0, 210.0));
  float knot = smoothstep(0.66, 0.86, layers(bent, 20.0, 26.0, 250.0));
  float body = smoothstep(0.22, 0.8, 0.55 * broad + 0.45 * fine);
  float light = (0.30 + 1.05 * body * body + 0.75 * thread * (0.35 + body) + 1.3 * knot) * (1.0 - 0.72 * lane);
  float thick = (0.45 + 0.75 * body + 0.35 * thread + 0.4 * knot) * (1.0 - 0.35 * lane);
  float hot = 0.5 + 0.5 * (broad - 0.5) + 0.35 * thread + 0.5 * knot - 0.3 * lane;
  outColor = vec4(light / 3.0, thick / 2.0, clamp(hot, 0.0, 1.0), 1.0);
}
