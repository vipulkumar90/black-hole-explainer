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
uniform float uCinema;     // 0 = real look (Doppler beaming, amber disk), 1 = film look (even brightness, white-hot thin disk)

#ifdef STAR
// "Feed it a star" (sandbox): compiled into a second copy of this shader, so every other page keeps the plain one.
uniform sampler2D uGas;    // the gas seen from above: column density, density x heat, density x velocity (x, z)
uniform float uGasSpan;    // the map covers -uGasSpan .. uGasSpan in x and z
uniform float uGasOn;      // 0..1 strength of the gas
uniform float uDiskOn;     // 0..1 how much of the everyday disk shows (it steps back while the star is torn apart)
uniform float uDiskGain;   // multiplies the disk's light (the flare once it has been fed)
uniform vec3 uStarPos;
uniform vec2 uStarDir;     // the star's long axis in the x-z plane (the end nearer the hole)
uniform vec4 uStarSize;    // half-lengths: long, wide, high; w = lopsidedness (teardrop)
uniform float uStarOn;     // 0..1 how solid the star's body is
#endif

out vec4 outColor;

const float DISK_IN = 3.0;   // innermost stable circular orbit = 3 r_s
const float DISK_OUT = 13.0;
#ifdef STAR
const float ESCAPE_R = 120.0;   // the torn star's gas reaches this far
#else
const float ESCAPE_R = 60.0;
#endif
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
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);   // quintic: no visible cell edges
  return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x), u.y),
             mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x), u.y), u.z);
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

// Flow-aligned streaks. Noise lives on (cos θ, sin θ, r): periodic in the angle, so there is no seam on the -x axis,
// and stretched along the orbit (low angular frequency, high radial frequency) so it reads as gas shear, not cells.
// Each octave fades to the mean once its radial wavelength is smaller than the pixel footprint fp (no shimmer).
float streakField(float r, float theta, float fp) {
  vec2 cs = vec2(cos(theta), sin(theta));
  float s = 0.0, wsum = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float A = 4.5 * pow(2.2, fi);          // angular frequency
    float K = 5.0 * pow(2.6, fi);          // radial frequency
    float rot = 2.4 * fi;
    vec2 q = A * vec2(cs.x * cos(rot) - cs.y * sin(rot), cs.x * sin(rot) + cs.y * cos(rot));
    float w = 0.55 / (1.0 + 1.6 * fi * fi);
    float vis = (1.0 - smoothstep(0.3, 1.0, fp * K)) * (1.0 - smoothstep(0.3, 1.0, fp * A / r));
    s += w * mix(0.5, vnoise3(vec3(q, r * K + 13.7 * fi)), vis);
    wsum += w;
  }
  return 0.5 + (s / wsum - 0.5) * 1.7;
}

// Emission + opacity where a ray crosses the disk plane at point p, travelling along rayDir.
// fp = footprint of one pixel on the disk (r_s), used to fade fine detail.
vec4 diskSample(vec3 p, vec3 rayDir, float fp, float lens) {
  float r = length(p.xz);
  if (r < DISK_IN || r > DISK_OUT) return vec4(0.0);

  // Keplerian flow: inner gas laps the outer gas, so the streaks shear into spirals
  float phi = atan(p.z, p.x);
  float omega = 0.9 * pow(r, -1.5);
  float swirl = phi + uTime * omega * 6.0;
  float sf = clamp(streakField(r, swirl + r * 0.2, fp), 0.0, 1.0);
  float streaks = mix(0.55 + 0.9 * sf * sf, 0.3 + 1.5 * sf * sf, uCinema);

  // temperature falls with radius (thin-disk T ∝ r^-3/4)
  float temp = pow(DISK_IN / r, 0.75);

  // Doppler beaming. Orbital speed β = √(0.5/(r-1)) (c = 1, r_s = 1); gas orbits clockwise seen from +y,
  // so the side at -x moves toward the camera.
  float beta = sqrt(0.5 / (r - 1.0));
  vec3 vel = normalize(vec3(p.z, 0.0, -p.x));
  float cosT = dot(vel, -rayDir);                   // -rayDir points toward the observer
  float gamma = 1.0 / sqrt(1.0 - beta * beta);
  float delta = mix(1.0, 1.0 / (gamma * (1.0 - beta * cosT)), uDoppler);
  delta = mix(delta, 1.0 + 0.25 * (delta - 1.0), uCinema);   // film look: beaming mostly evened out
  float grav = sqrt(max(1.0 - uGravity / r, 0.0));  // gravitational redshift (off when gravity is off)
  float shift = delta * grav;

  float edge = smoothstep(DISK_IN, DISK_IN + 0.6, r) * (1.0 - smoothstep(DISK_OUT - 4.5, DISK_OUT, r));
  float intensity = pow(shift, 3.0) * temp * streaks * edge;
  vec3 col = heat(temp * shift * 1.05) * intensity * 2.4;
  float alpha = clamp(edge * (0.55 + 0.45 * temp) * streaks, 0.0, 0.95);
  if (uCinema > 0.0) {
    // white-hot over most of the disk, warm orange only at the outer rim; brightness falls off faster outward
    float tf = pow(DISK_IN / r, 1.15);
    vec3 hot = mix(vec3(1.0, 0.93, 0.8), vec3(1.0, 0.5, 0.16), smoothstep(5.0, 12.0, r));
    vec3 cine = hot * pow(shift, 2.0) * tf * streaks * edge * 1.25;
    cine *= 1.0 - lens * smoothstep(3.5, 7.0, r);   // film look: the lensed halo is a thin bright arc, not a wide wash
    col = mix(col, cine, uCinema);
    alpha = mix(alpha, clamp(edge * (0.4 + 0.5 * tf) * streaks, 0.0, 0.92) * (1.0 - lens * smoothstep(3.5, 7.0, r)), uCinema);
  }
  return vec4(col, alpha);
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

#ifdef STAR
// ---------- the star being eaten ----------
// Position relative to the star, squeezed so that its (egg or teardrop shaped) surface becomes the unit sphere.
vec3 starLocal(vec3 p) {
  vec3 d = p - uStarPos;
  float s = (d.x * uStarDir.x + d.z * uStarDir.y) / uStarSize.x;
  float k = uStarSize.w;
  s /= s > 0.0 ? 1.0 + k : 1.0 - 0.4 * k;                       // the end nearer the hole is drawn out ...
  float w = (d.z * uStarDir.x - d.x * uStarDir.y) / uStarSize.y;
  float thin = 1.0 - 0.75 * k * clamp(s, -0.6, 1.0);            // ... and narrower
  float loose = 2.0 * k * (1.0 - uStarOn);                       // as it dissolves it takes the shape of its gas, wide and flat
  return vec3(s, d.y / (uStarSize.z * thin) * (1.0 + 1.3 * loose), w / (thin * (1.0 + 0.3 * loose)));
}

// The star's own colours, from its cool rim to its hot middle (the disk's ramp ends in blue-white, which bleaches a star).
vec3 sunHeat(float t) {
  vec3 c = mix(vec3(0.2, 0.016, 0.001), vec3(0.62, 0.11, 0.007), smoothstep(0.0, 0.4, t));
  c = mix(c, vec3(0.92, 0.34, 0.035), smoothstep(0.3, 0.7, t));
  return mix(c, vec3(1.25, 0.84, 0.3), smoothstep(0.65, 1.15, t));
}

// Boiling surface: folded mottling that reads from afar, granules that appear from closer by. q = point on the unit
// sphere (so the pattern is drawn out with the star), mu = 1 in the middle of the face and 0 at its rim.
vec3 starSurface(vec3 q, float mu, float px) {
  float slow = uTime * 0.09;
  float m = vnoise3(q * 2.3 + vec3(7.0, slow, 0.0));
  vec3 s = q + 0.35 * (m - 0.5) * vec3(1.0, -1.0, 0.7) + 0.12 * (vnoise3(q * 5.0 - slow) - 0.5);   // folds the grain
  float g = vnoise3(s * 6.0 + vec3(0.0, 1.7 * slow, 3.0));
  float g2 = smoothstep(0.2, 0.62, vnoise3(s * 15.0 - vec3(2.5 * slow, 0.0, 0.0)));   // flat bright cells, dark lanes
  float g3 = vnoise3(s * 34.0 + vec3(0.0, 0.0, 4.0 * slow));
  float boil = 0.45 * (m - 0.5) + 0.5 * (g - 0.5) + 0.3 * (g2 - 0.65) * (1.0 - smoothstep(0.03, 0.09, px))
             + 0.3 * (g3 - 0.5) * (1.0 - smoothstep(0.012, 0.04, px));   // grain smaller than a pixel is left out
  boil *= 0.35 + 0.65 * mu;                                     // the rim is seen edge-on: its grain evens out
  return sunHeat(0.16 + 0.37 * (mu + sqrt(mu)) + 0.8 * boil) * (0.6 + 0.4 * mu) * (1.0 + 0.6 * boil);
}

// The star along the ray segment a -> b. Returns its light and coverage; `halo` keeps the point (xyz) where the ray came
// closest and its distance from the centre (w), for the corona. Squeezing space turns the star into a sphere and
// (over one short step) keeps the ray straight, so where they meet is the plain line-and-sphere formula: exact edges
// whatever the step length.
vec4 starAlong(vec3 a, vec3 b, float px, inout vec4 halo) {
  vec3 A = starLocal(a);
  vec3 D = starLocal(b) - A;
  float dd = dot(D, D), ad = dot(A, D);
  vec3 C = A + clamp(-ad / dd, 0.0, 1.0) * D;
  float n = length(C);
  if (n < halo.w) halo = vec4(C + 1e-5, n);                      // never exactly 0: it gets normalized
  float near2 = max(dot(A, A) - ad * ad / dd, 0.0);             // closest approach of the whole line, squared
  if (near2 >= 1.0) return vec4(0.0);
  float hit = (-ad - sqrt(dd * (1.0 - near2))) / dd;
  if (hit > 1.0 || dot(A + D, D) < 0.0 && n > 1.0) return vec4(0.0);   // the next step gets there
  if (hit < 0.0 && n > 1.0) return vec4(0.0);                   // already past it
  vec3 q = normalize(A + max(hit, 0.0) * D);
  float mu = sqrt(1.0 - near2);
  float pxs = px / uStarSize.y;
  // It dissolves from the drawn-out end back, unevenly, and thins to fog there: that shows the same gas beneath it.
  float peel = 0.6 * min(5.0 * uStarSize.w, 1.0);
  float keep = uStarOn * (1.0 + peel) - peel * clamp(0.5 + 0.5 * q.x + 0.5 * (vnoise3(q * vec3(1.5, 4.0, 4.0)) - 0.5), 0.0, 1.0);
  keep = clamp(keep, 0.0, 1.0);
  float cover = smoothstep(0.0, 2.0 * pxs, 1.0 - sqrt(near2)) * (1.0 - exp(-40.0 * keep * keep * keep * pow(mu, 4.0 - 3.0 * keep)));
  return vec4(starSurface(q, mix(0.5, mu, keep), pxs), cover);   // thin gas is evenly orange, without a rim
}

// Corona: a bright skin and a faint wide veil, both a little uneven.
vec3 starCorona(vec4 halo) {
  float gap = max(halo.w - 1.0, 0.0) * halo.w / length(halo.xyz / uStarSize.xzy);   // squeezed distance -> true distance
  gap *= 1.5 / uStarSize.y;                                   // the glow grows with the star
  float veil = max(1.0 - 0.5 * gap, 0.0);                    // gone 1.3 star radii out, inside the range trace() looks at
  float uneven = 0.55 + 0.9 * vnoise3(normalize(halo.xyz) * 3.5 + uTime * 0.08);
  return uneven * (vec3(1.0, 0.36, 0.07) * 0.4 * exp(-8.0 * gap) + vec3(1.0, 0.22, 0.04) * 0.12 * veil * veil * veil);
}

// The gas along the ray segment a -> b: a slab around the disk plane whose column density comes from the map. The
// up-and-down profile is a Gaussian, integrated exactly, so thickness does not depend on the step length.
// fp = footprint of one pixel there (r_s).
vec4 gasAlong(vec3 a, vec3 b, float fp) {
  // every piece of one passage reads the map where the ray meets the plane, or thin strands would show the steps
  float fall = a.y - b.y;
  vec3 p = mix(a, b, clamp(a.y / (abs(fall) > 1e-4 ? fall : 1e-4), -6.0, 7.0));
  float r = length(p.xz);
  float H = 0.05 + 0.02 * r;
  vec2 uv = p.xz / uGasSpan;
  float edge = 1.0 - smoothstep(0.85, 0.98, max(abs(uv.x), abs(uv.y)));
  if (edge <= 0.0 || r < 1.2) return vec4(0.0);
  float lod = log2(max(fp * float(textureSize(uGas, 0).x) / (2.0 * uGasSpan), 1.0));
  vec4 g = textureLod(uGas, 0.5 * uv + 0.5, lod);               // not texture(): its hidden derivatives make the driver run every step
  if (g.r < 1e-5) return vec4(0.0);
  float dy = b.y - a.y;
  float len = distance(a, b);
  float inSlab = abs(dy) > 1e-3 ? abs(tanh(0.85 * b.y / H) - tanh(0.85 * a.y / H)) * 0.5 * len / abs(dy)
                                : exp(-0.5 * a.y * a.y / (H * H)) * len / (2.5 * H);
  float hot = 1.0 - exp(-14.0 * g.g / g.r);                      // shocks: most of the gas has none at all
  vec3 v = vec3(g.b, 0.0, g.a) / g.r;
  float b2 = min(dot(v, v), 0.8);
  float delta = mix(1.0, sqrt(1.0 - b2) / (1.0 - dot(v, normalize(a - b))), uDoppler);
  delta = mix(delta, 1.0 + 0.25 * (delta - 1.0), uCinema);
  float shift = clamp(delta, 0.4, 1.8) * sqrt(max(1.0 - uGravity / r, 0.0));
  float tau = g.r * inSlab * edge * uGasOn;
  float alpha = 1.0 - exp(-tau);
  // hotter where it is dense, where streams collide, and deep in the hole's gravity
  float dense = 1.0 - exp(-0.35 * g.r);
  float deep = 1.0 - smoothstep(2.0, 25.0, r);
  float t = 0.12 + 0.42 * dense + 0.5 * hot + 0.22 * deep;
  float rich = log2(1.0 + g.r);                                   // still tells strands apart where `dense` is full
  // thin gas stays amber (pale and faint reads as grey), a dense core the star's yellow; only shocked gas goes paler
  vec3 hue = min(heat(min(t * shift, 0.45 + 0.4 * dense)), mix(vec3(1.0, 0.44 + 0.2 * smoothstep(1.5, 7.0, rich), 0.13), vec3(1.0, 0.82, 0.58), hot));
  float power = pow(shift, 2.5) * (0.35 + 0.75 * dense + 1.3 * hot + 0.7 * deep);
  float most = 0.8 + 0.06 * rich + 2.2 * hot;                     // levels off, or the screen would bleach the yellow to white
  vec3 col = hue * most * (1.0 - exp(-power / most));
  return vec4(col, alpha);
}
#endif

// Critical impact parameter: where the shadow edge (photon ring) sits. With bending scaled by g, the photon sphere is
// at r = 1.5g and b_c = (3√3/2)·g. Below g = 2/3 the photon sphere is inside the horizon, so there is no ring:
// the shadow edge is then just the horizon, at b = 1/√(1−g).
float shadowB() {
  return uGravity >= 0.6667 ? 2.598 * uGravity : inversesqrt(max(1.0 - uGravity, 1e-3));
}

vec3 camPos() {
  return uDist * vec3(cos(uElev) * sin(uAzim), sin(uElev), cos(uElev) * cos(uAzim));
}

// Camera ray for a render-pixel position (the camera sits on a sphere around the hole, always looking at the centre).
vec3 rayDirAt(vec2 frag, out vec2 uv) {
  vec3 fwd = normalize(-camPos());
  // world "up" degenerates exactly over a pole; the app limits elevation to ~85°, this is just a safety net
  vec3 worldUp = abs(fwd.y) > 0.9999 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(fwd, worldUp));
  vec3 up = cross(right, fwd);
  uv = (frag - uCenter) / (0.5 * uResolution.y);
  return normalize(fwd + (uv.x * right + uv.y * up) * uTanHalf);
}

// Impact parameter b = |p × v| of the camera ray: conserved along the whole path, smooth across the screen.
float impactAt(vec2 frag) {
  vec2 uv;
  vec3 d = rayDirAt(frag, uv);
  return length(cross(camPos(), d));
}

// One ray through render-pixel position `frag`; returns linear light. pxB = change of b across one pixel (for edge AA).
vec3 trace(vec2 frag, float pxB) {
  vec2 uv;
  vec3 dir = rayDirAt(frag, uv);
  vec3 pos = camPos();
  vec3 vel = dir;
  float h2 = dot(cross(pos, vel), cross(pos, vel));

  vec3 col = vec3(0.0);
  float trans = 1.0;     // remaining transparency along the ray
  float path = 0.0;      // distance travelled, for the pixel footprint
  float crossings = 0.0; // disk crossings so far: lensed images are squeezed, so later ones need coarser detail
  bool captured = false;
#ifdef STAR
  vec4 halo = vec4(1.0, 0.0, 0.0, 1e3);   // where the ray came closest to the star, and how close (its corona)
  bool met = false;      // the star's surface counts once per ray, however many steps are inside it
#endif

  for (int i = 0; i < 400; i++) {
    if (i >= uSteps) break;
    float r = length(pos);
    // adaptive step: fine near the hole, coarse far away
    float dt = clamp(0.06 * r * r / (r + 4.0), 0.03, 1.2);
#ifdef STAR
    dt = max(dt, min(0.04 * r, 5.0) * step(30.0, r));       // the show's camera stands far off: stride there
#endif
    vec3 prev = pos;
    vec3 acc = -1.5 * uGravity * h2 * pos / pow(r, 5.0);   // uGravity scales how much light bends
    vel += acc * dt;
    pos += vel * dt;
    path += dt;

#ifdef STAR
    if (uStarOn > 0.0) {
      vec3 toStar = pos - uStarPos;
      float reach = 2.4 * uStarSize.x + dt;
      if (dot(toStar, toStar) < reach * reach) {
        // the hole's second image is squeezed small: coarser grain there
        float squeeze = 1.0 + 6.0 * (1.0 - dot(dir, normalize(vel)));
        vec4 body = starAlong(prev, pos, uPixelAngle * path * squeeze, halo);
        if (met) body.a = 0.0;
        else met = body.a > 0.0;
        col += trans * body.a * body.rgb;
        trans *= 1.0 - body.a;
        if (trans < 0.02) break;
      }
    }
    // the gas hugs the disk plane: skip steps that stay above or below it
    if (prev.y * pos.y < 0.0 || min(abs(prev.y), abs(pos.y)) < 0.15 + 0.06 * r) {
      float turned = 1.0 - dot(dir, normalize(vel));           // 0..2: strongly bent images are squeezed
      vec4 gas = gasAlong(prev, pos, uPixelAngle * path * (1.0 + 6.0 * turned));
      col += trans * gas.a * gas.rgb;
      trans *= 1.0 - gas.a;
      if (trans < 0.02) break;
    }
#endif
    // disk crossing (y changes sign) → can happen several times: over, under, and around
#ifdef STAR
    if (uDiskOn > 0.0 && prev.y * pos.y < 0.0) {
#else
    if (prev.y * pos.y < 0.0) {
#endif
      vec3 hit = mix(prev, pos, prev.y / (prev.y - pos.y));
      vec3 vn = normalize(vel);
      float bend = acos(clamp(dot(dir, vn), -1.0, 1.0));   // total deflection: strongly bent images are minified
      float fp = uPixelAngle * path / max(abs(vn.y), 0.1) * (1.0 + 5.0 * crossings) * (1.0 + 3.0 * bend * bend);
      crossings += 1.0;
      vec4 d = diskSample(hit, vn, fp, smoothstep(0.7, 1.5, bend));
      // 3rd and later images pile up into a hairline at the shadow edge: fade them in over a few pixels
      if (crossings > 2.5) d *= smoothstep(0.5, 3.0, (sqrt(h2) - shadowB()) / max(pxB, 1e-4));
#ifdef STAR
      d.a *= uDiskOn;
      d.rgb *= pow(vec3(1.0, 0.4, 0.1), vec3(1.0 - uDiskOn));     // cools through amber as it steps back, and re-lights the same way
      d.rgb *= 1.0 + (uDiskGain - 1.0) / (1.0 + 4.0 * d.r) * vec3(1.0, 0.78, 0.5);   // the flare: golden, and strongest where the disk is dim, so the bright side does not clip to white
#endif
      col += trans * d.rgb * d.a;
      trans *= 1.0 - d.a;
      if (trans < 0.02) break;
    }
    if (length(pos) < 1.0) { captured = true; break; }
    if (r > ESCAPE_R && dot(pos, vel) > 0.0) break;
  }

  // Photon ring: rays whose impact parameter b is just above the critical b_c skimmed the photon sphere and circled
  // the hole before escaping. b is conserved, so the ring is exact and smooth. Only the outer side of the edge exists
  // (the analytic coverage cov rises from 0 to 1 across one pixel), so captured and escaped rays agree on the edge.
  float b = sqrt(h2);
  float bRing = shadowB();
  float px = max(pxB, 1e-4);
  float cov = smoothstep(-0.5, 0.5, (b - bRing) / px);
  float w0 = mix(0.06, 0.035, uCinema);
  float wRing = max(w0, 0.7 * px);                    // never thinner than a pixel, same total light
  float rd = (b - bRing) / wRing;
  float ring = exp(-rd * rd) * (w0 / wRing) * smoothstep(0.6667, 0.75, uGravity);
  float side = 0.55 + 0.45 * (1.0 - smoothstep(-0.6, 0.6, uv.x / max(length(uv), 1e-4))); // Doppler: brighter where gas approaches
  side = mix(side, 0.9, uCinema);
  vec3 ringTint = mix(vec3(1.0, 0.8, 0.58), vec3(1.0, 0.95, 0.88), uCinema);
  col += trans * cov * ringTint * ring * side * 1.35;
  // A faint glow hugging the shadow edge (light scattered in the eye and the lens, which a real photo shows).
  col += trans * cov * vec3(1.0, 0.62, 0.34) * mix(0.07, 0.025, uCinema) * exp(-max(b - bRing, 0.0) * 1.2) * side;
#ifdef STAR
  if (halo.w < 1e3) col += trans * uStarOn * uStarOn * starCorona(halo);
#endif
  if (!captured) col += trans * cov * sky(normalize(vel));
  return col;
}

void main() {
  // Edge anti-aliasing: near the shadow edge the capture decision flips per pixel, so there (and only there) average
  // 8 sub-pixel rays; the analytic coverage in trace() smooths the rest. Everywhere else: one ray.
  float b0 = impactAt(gl_FragCoord.xy);
  float pxB = fwidth(b0);
  int rays = abs(b0 - shadowB()) < 2.5 * pxB + 0.05 ? 8 : 1;
  vec3 col = vec3(0.0);
  // one call of trace() for both cases: compilers copy the whole function per call, and it takes seconds to compile
  for (int k = 0; k < rays; k++) {
    vec2 o = rays == 1 ? vec2(0.0) : vec2((float(k) + 0.5) / 8.0, (float((k * 3) % 8) + 0.5) / 8.0) - 0.5;
    col += trace(gl_FragCoord.xy + o, pxB);
  }
  col /= float(rays);

  col = aces(col * mix(1.1, 0.9, uCinema));
  col = pow(col, vec3(1.0 / 2.2));

  // film grain (animated, luminance-weighted so blacks stay black-ish)
  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) - 0.5;
  col += g * uGrain * (0.35 + 0.65 * dot(col, vec3(0.333)));

  outColor = vec4(col, 1.0);
}
