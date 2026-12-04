#version 300 es
// Schwarzschild black hole, ray-marched. Units: Schwarzschild radius r_s = 1.
// Rays are traced backwards from the camera; the photon orbit equation is integrated as
//   a = -1.5 * h² * p / |p|⁵   (h = |p × v|, conserved angular momentum)
// which reproduces light bending exactly for a non-rotating black hole.
precision highp float;

uniform vec2 uResolution;  // render target size in px
uniform vec2 uCenter;      // hole centre in render px (origin bottom-left)
uniform float uTanHalf;    // tan(half vertical FOV)
uniform float uTime;       // seconds (disk flow)
uniform float uDist;       // camera distance
uniform float uElev;       // camera elevation above disk plane (rad)
uniform float uAzim;       // camera azimuth around the hole (rad)
uniform float uGravity;    // 0 = light travels straight, 1 = real Schwarzschild bending
uniform float uDoppler;    // 0 = ignore the gas's motion (even brightness all round), 1 = real Doppler beaming
uniform int uSteps;        // max integration steps (quality tier)
uniform float uGrain;      // film grain amount
uniform float uPixelAngle; // angular size of one render pixel (rad)

// "Feed it a star" (sandbox): a star and the stream torn off it, as glowing Gaussian blobs the light rays pass through.
// Off (uBlobN = 0, uDiskGain = 1) the picture is exactly the one without this feature.
const int MAX_BLOBS = 12;
uniform int uBlobN;              // how many blobs are active
uniform vec4 uBlobA[MAX_BLOBS];  // xyz = position (r_s units), w = radius (Gaussian sigma-ish)
uniform vec3 uBlobB[MAX_BLOBS];  // colour * peak brightness (path-integrated through the blob centre)
uniform vec4 uBlobBound;         // sphere (xyz centre, w radius) around all blobs: rays that miss it skip the blob loop
uniform float uDiskGain;         // multiplies the disk's light (the flare after the star is eaten); 1 = normal

out vec4 outColor;

const float DISK_IN = 3.0;   // innermost stable circular orbit = 3 r_s
const float DISK_OUT = 13.0;
const float ESCAPE_R = 60.0;
const float PI = 3.14159265;

// ---------- hashing / noise ----------
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return s;
}

// ---------- star field (sampled with the *bent* ray direction → lensing distortion for free) ----------
vec3 starLayer(vec3 dir, float scale, float density) {
  vec3 p = dir * scale;
  vec3 cell = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash13(cell);
  if (h > density) return vec3(0.0);
  vec3 jitter = vec3(hash13(cell + 11.0), hash13(cell + 23.0), hash13(cell + 37.0)) - 0.5;
  // distance in cell units → radians (one cell ≈ 1/scale rad) → pixels, so every star is ~1 px wide
  float dPx = length(f - jitter * 0.7) / (scale * uPixelAngle);
  float mag = pow(hash13(cell + 5.0), 5.0);           // few bright, many faint
  float core = exp(-dPx * dPx * 2.2) * (0.05 + 1.6 * mag);
  float t = hash13(cell + 71.0);                        // colour temperature
  vec3 tint = mix(vec3(1.0, 0.8, 0.62), vec3(0.74, 0.84, 1.0), t);
  return tint * core;
}
vec3 sky(vec3 dir) {
  vec3 c = starLayer(dir, 60.0, 0.07) * 1.2
         + starLayer(dir, 130.0, 0.05) * 0.7
         + starLayer(dir, 260.0, 0.04) * 0.45;
  // barely-there dust band: texture, not haze
  float bandY = dir.y * 2.6 + 0.35 * dir.x;   // x*x, not pow(): pow() of a negative base is undefined in GLSL
  float band = exp(-bandY * bandY * 4.0);
  float dust = fbm(vec2(atan(dir.z, dir.x) * 4.0, dir.y * 9.0));
  c += vec3(0.012, 0.011, 0.016) * band * dust * dust;
  return c;
}

// ---------- accretion disk ----------
// blackbody-ish ramp: deep red → amber → white-hot
vec3 heat(float t) {
  t = clamp(t, 0.0, 1.6);
  vec3 c = mix(vec3(0.45, 0.06, 0.01), vec3(1.0, 0.42, 0.1), smoothstep(0.0, 0.45, t));
  c = mix(c, vec3(1.0, 0.82, 0.58), smoothstep(0.4, 0.85, t));
  c = mix(c, vec3(0.86, 0.92, 1.0), smoothstep(0.9, 1.5, t)); // blueshifted beyond white
  return c;
}

// Emission + opacity where a ray crosses the disk plane at point p, travelling along rayDir.
vec4 diskSample(vec3 p, vec3 rayDir) {
  float r = length(p.xz);
  if (r < DISK_IN || r > DISK_OUT) return vec4(0.0);

  // Keplerian flow: inner gas laps the outer gas → spiral streaks
  float phi = atan(p.z, p.x);
  float omega = 0.9 * pow(r, -1.5);
  float swirl = phi + uTime * omega * 6.0;
  // atan() jumps from +π to −π on the −x axis, which would leave a hard seam in the noise. Just past −π,
  // fade to the sample from one full turn later (phi + 2π): that matches the value at +π, so the texture closes.
  float seam = 1.0 - smoothstep(-PI, -PI + 0.8, phi);
  float streaks = fbm(vec2(r * 1.6, swirl * 3.0 + r * 0.6));
  if (seam > 0.0) streaks = mix(streaks, fbm(vec2(r * 1.6, (swirl + 2.0 * PI) * 3.0 + r * 0.6)), seam); // only near the seam
  streaks = 0.55 + 0.9 * streaks * streaks;

  // temperature falls with radius (thin-disk T ∝ r^-3/4)
  float temp = pow(DISK_IN / r, 0.75);

  // Doppler beaming. Orbital speed β = √(0.5/(r-1)) (c = 1, r_s = 1); gas orbits clockwise seen from +y,
  // so the side at -x moves toward the camera.
  float beta = sqrt(0.5 / (r - 1.0));
  vec3 vel = normalize(vec3(p.z, 0.0, -p.x));
  float cosT = dot(vel, -rayDir);                   // -rayDir points toward the observer
  float gamma = 1.0 / sqrt(1.0 - beta * beta);
  float delta = mix(1.0, 1.0 / (gamma * (1.0 - beta * cosT)), uDoppler);
  float grav = sqrt(max(1.0 - uGravity / r, 0.0));  // gravitational redshift (off when gravity is off)
  float shift = delta * grav;

  float edge = smoothstep(DISK_IN, DISK_IN + 0.6, r) * (1.0 - smoothstep(DISK_OUT - 4.5, DISK_OUT, r));
  float intensity = pow(shift, 3.0) * temp * streaks * edge;
  vec3 col = heat(temp * shift * 1.05) * intensity * 2.4;
  float alpha = clamp(edge * (0.55 + 0.45 * temp) * streaks, 0.0, 0.95);
  return vec4(col, alpha);
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Light picked up by a ray segment a→b passing through the blobs. For each blob: the Gaussian's path integral along
// the segment = exp(-d²/s²) (d = closest distance of the line to the centre) times the share of the Gaussian's
// chord that lies inside the segment (erf, approximated with tanh). Exact for any step length, so a big far-away
// step can't skip over a small star.
vec3 blobLight(vec3 a, vec3 b) {
  vec3 seg = b - a;
  float len = length(seg);
  if (len < 1e-5) return vec3(0.0);
  vec3 u = seg / len;
  vec3 mid = 0.5 * (a + b);
  vec3 sum = vec3(0.0);
  for (int k = 0; k < MAX_BLOBS; k++) {
    if (k >= uBlobN) break;
    vec4 blob = uBlobA[k];
    float s = blob.w;
    vec3 c = blob.xyz - a;
    if (dot(blob.xyz - mid, blob.xyz - mid) > (0.5 * len + 3.0 * s) * (0.5 * len + 3.0 * s)) continue; // cheap reject
    float t = dot(c, u);                       // where the line passes closest, measured from a
    float d2 = dot(c, c) - t * t;              // squared closest distance
    if (d2 > 9.0 * s * s) continue;
    float cover = 0.5 * (tanh(1.2 * (len - t) / s) - tanh(1.2 * (-t) / s));
    sum += uBlobB[k] * exp(-d2 / (s * s)) * cover;
  }
  return sum;
}

void main() {
  // camera
  // camera on a sphere around the hole, always looking at the centre
  vec3 camPos = uDist * vec3(cos(uElev) * sin(uAzim), sin(uElev), cos(uElev) * cos(uAzim));
  vec3 fwd = normalize(-camPos);
  // world "up" degenerates exactly over a pole; the app limits elevation to ~85°, this is just a safety net
  vec3 worldUp = abs(fwd.y) > 0.9999 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(fwd, worldUp));
  vec3 up = cross(right, fwd);
  vec2 uv = (gl_FragCoord.xy - uCenter) / (0.5 * uResolution.y);
  vec3 dir = normalize(fwd + (uv.x * right + uv.y * up) * uTanHalf);

  vec3 pos = camPos;
  vec3 vel = dir;
  float h2 = dot(cross(pos, vel), cross(pos, vel));

  vec3 col = vec3(0.0);
  float trans = 1.0;     // remaining transparency along the ray
  bool captured = false;

  for (int i = 0; i < 400; i++) {
    if (i >= uSteps) break;
    float r = length(pos);
    // adaptive step: fine near the hole, coarse far away
    float dt = clamp(0.06 * r * r / (r + 4.0), 0.03, 1.2);
    vec3 prev = pos;
    vec3 acc = -1.5 * uGravity * h2 * pos / pow(r, 5.0);   // uGravity scales how much light bends
    vel += acc * dt;
    pos += vel * dt;

    // disk crossing (y changes sign) → can happen several times: over, under, and around
    if (prev.y * pos.y < 0.0) {
      vec3 hit = mix(prev, pos, prev.y / (prev.y - pos.y));
      vec4 d = diskSample(hit, normalize(vel));
      col += trans * d.rgb * uDiskGain * d.a;
      trans *= 1.0 - d.a;
      if (trans < 0.02) break;
    }
    if (uBlobN > 0 && distance(0.5 * (prev + pos), uBlobBound.xyz) < uBlobBound.w + 0.5 * dt) col += trans * blobLight(prev, pos);
    if (length(pos) < 1.0) { captured = true; break; }
    if (r > ESCAPE_R && dot(pos, vel) > 0.0) break;
  }

  if (!captured) {
    col += trans * sky(normalize(vel));
    // Photon ring: rays whose impact parameter b is just above the critical b_c = 3√3/2 skimmed the
    // photon sphere and circled the hole before escaping. b = |p × v| is conserved, so this is exact and smooth.
    // With bending scaled by g, the photon sphere sits at r = 1.5g and the critical impact parameter is
    // b_c = (3√3/2)·g. Below g = 2/3 the photon sphere is inside the horizon, so there is no ring at all:
    // the shadow edge is then just the horizon, at b = 1/√(1−g).
    float b = sqrt(h2);
    float bRing = uGravity >= 0.6667 ? 2.598 * uGravity : inversesqrt(max(1.0 - uGravity, 1e-3));
    float rd = (b - bRing) / 0.06;
    float ring = exp(-rd * rd) * smoothstep(0.6667, 0.75, uGravity);
    float side = 0.55 + 0.45 * (1.0 - smoothstep(-0.6, 0.6, uv.x / max(length(uv), 1e-4))); // Doppler: brighter where gas approaches
    col += trans * vec3(1.0, 0.8, 0.58) * ring * side * 1.35;
    // A faint glow hugging the shadow edge (light scattered in the eye and the lens, which a real photo shows).
    col += trans * vec3(1.0, 0.62, 0.34) * 0.07 * exp(-max(b - bRing, 0.0) * 1.2) * side;
  }

  col = aces(col * 1.1);
  col = pow(col, vec3(1.0 / 2.2));

  // film grain (animated, luminance-weighted so blacks stay black-ish)
  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) - 0.5;
  col += g * uGrain * (0.35 + 0.65 * dot(col, vec3(0.333)));

  outColor = vec4(col, 1.0);
}
