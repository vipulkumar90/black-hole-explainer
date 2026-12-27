#version 300 es
// Schwarzschild black hole, ray-traced. Units: Schwarzschild radius r_s = 1.
// Rays are traced backwards from the camera with the photon orbit equation u'' = 1.5 u² - u (u = 1/r, in the angle
// travelled round the hole; see follow()), which is exact for a non-rotating black hole.
// Only the star show also walks through space step by step, to collect the light of the gas: a = -1.5 h² p / |p|⁵.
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
uniform int uSteps;        // star show: max steps through the gas (quality tier)
uniform float uGrain;      // film grain amount
uniform float uPixelAngle; // angular size of one render pixel (rad)
uniform float uCinema;     // 0 = real look (Doppler beaming, amber disk), 1 = film look (even brightness, white-hot thin disk)
uniform sampler2D uSky;      // photo of the whole sky in galactic coordinates (its stars removed)
uniform sampler2D uStars;    // the brightest real stars: two per cell of a cube map (scripts/sky/build_sky.py)
uniform float uSkyOn;        // 0..1: fades those two in once they are loaded
uniform sampler2D uDisk;     // the disk's fine structure, painted once by disk.frag.glsl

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
#ifdef FALL
// "Fall in" (sandbox): a third copy, never together with STAR. The camera falls freely from rest far away.
uniform mat3 uLook;        // where the camera looks: columns right, up, forward (world space)
uniform float uFallB;      // speed of the fall, sqrt(1/uDist) (eased in from 0 when the show starts)
uniform float uFallFade;   // 0..1 brightness, to black at the end
#endif

out vec4 outColor;

const float DISK_IN = 3.0;   // innermost stable circular orbit = 3 r_s
const float DISK_OUT = 13.0;
#ifdef STAR
const float ESCAPE_R = 120.0;   // the torn star's gas reaches this far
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

// ---------- the sky ----------
// Sampled with the bent ray direction, so lensing comes for free. jx, jy: how far that direction moves per pixel.
// Bending magnifies the sky or squeezes it: clouds are smeared to arcs, stars are points and stay round.

// Turns world directions into galactic ones (x: centre of the Milky Way, z: its north pole).
const mat3 GALAXY = mat3(0.221534, -0.928968, 0.296548,  0.173648, 0.336824, 0.925417,  -0.959567, -0.153516, 0.235932);
const float FINE = 0.003;    // a typical pixel [rad]: fixes how bright stars too crowded to tell apart look together

vec2 skyUv(vec3 g) {
  return vec2(0.5 - atan(g.y, g.x) / (2.0 * PI), 0.5 - asin(clamp(g.z, -1.0, 1.0)) / PI);
}

// The file holds the photo brightened, to keep its dark parts smooth.
vec3 photoLight(vec3 c) { return pow(c, vec3(1.36)) * uSkyOn; }

// The photo. Gradients by hand: atan() jumps at the seam.
vec3 skyPhoto(vec3 g, vec3 jx, vec3 jy) {
  float q = max(dot(g.xy, g.xy), 1e-4);
  vec2 dx = vec2((g.y * jx.x - g.x * jx.y) / (q * 2.0 * PI), -jx.z / (sqrt(q) * PI));
  vec2 dy = vec2((g.y * jy.x - g.x * jy.y) / (q * 2.0 * PI), -jy.z / (sqrt(q) * PI));
  return photoLight(textureGrad(uSky, skyUv(g), dx, dy).rgb);
}

// Stars are about a pixel wide, so a coarse picture makes them big: dim them there, or the sky looks like snow.
float finePixel() { return min(1.0, pow(0.001 / uPixelAngle, 0.75)); }

// Offset on the sky -> offset in pixels (inverse of the matrix jx, jy).
vec2 toPixels(vec3 off, vec3 jx, vec3 jy) {
  float a = dot(jx, jx), b = dot(jx, jy), c = dot(jy, jy);
  float u = dot(off, jx), v = dot(off, jy);
  return vec2(c * u - b * v, a * v - b * u) / max(a * c - b * b, 1e-20);
}

// Invented faint stars, more of them where the Milky Way is bright. Where many share a pixel only their mean light is
// left (no shimmer), the same on a coarse and a fine picture.
vec3 faintStars(vec3 g, vec3 jx, vec3 jy, float scale, float density, float milky) {
  float crowd = smoothstep(0.35, 0.8, scale * sqrt(max(dot(jx, jx), dot(jy, jy))));
  float ref = scale * FINE;
  vec3 mean = vec3(0.19, 0.18, 0.18) * density * (1.0 + milky) * ref * ref * ref;
  vec3 p = g * scale;
  vec3 cell = floor(p);
  float h = hash13(cell);
  if (crowd >= 1.0 || h > density * 4.0) return mean * crowd;
  float here = min(9.0 * dot(photoLight(textureLod(uSky, skyUv(normalize(cell + 0.5)), 3.0).rgb), vec3(0.333)), 3.0);
  if (h > density * (1.0 + here)) return mean * crowd;
  vec3 jitter = vec3(hash13(cell + 11.0), hash13(cell + 23.0), hash13(cell + 37.0)) - 0.5;
  vec3 off = (fract(p) - 0.5 - jitter * 0.7) / scale;
  vec2 px = toPixels(off, jx, jy);
  float depth = dot(off, g) / uPixelAngle;                       // dims stars that lie off the sphere
  float mag = pow(hash13(cell + 5.0), 5.0);                       // few bright, many faint
  float core = exp(-(dot(px, px) + depth * depth) * 2.2) * (0.05 + 1.1 * mag) * finePixel();
  vec3 tint = mix(vec3(1.0, 0.8, 0.62), vec3(0.74, 0.84, 1.0), hash13(cell + 71.0));
  return mix(tint * core, mean, crowd);
}

// The brightest stars of the real sky, each in its true place, brightness and colour.
vec3 realStars(vec3 g, vec3 jx, vec3 jy) {
  float pixel = sqrt(max(dot(jx, jx), dot(jy, jy)));
  float fade = 1.0 - smoothstep(0.004, 0.009, pixel);             // a dot must stay smaller than a cell
  if (fade <= 0.0) return vec3(0.0);
  vec3 m = abs(g);
  int axis = m.x >= m.y && m.x >= m.z ? 0 : m.y >= m.z ? 1 : 2;
  vec3 q = axis == 0 ? g.yzx : axis == 1 ? g.zxy : g;             // q.z points out of the cube's face
  float side = q.z < 0.0 ? -1.0 : 1.0;
  int row = (axis * 2 + (q.z < 0.0 ? 1 : 0)) * 64;
  ivec2 first = ivec2(floor((q.xy / abs(q.z) * 0.5 + 0.5) * 64.0 - 0.5));
  vec3 area = cross(jx, jy);
  float lens = clamp(uPixelAngle / sqrt(max(length(area), 1e-12)), 0.5, 2.0);   // magnified stars are brighter
  vec3 c = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    ivec2 cell = first + ivec2(i & 1, (i >> 1) & 1);
    if (min(cell.x, cell.y) < 0 || max(cell.x, cell.y) > 63) continue;
    vec4 s = texelFetch(uStars, ivec2(cell.x * 2 + (i >> 2), row + cell.y), 0);
    if (s.z == 0.0) continue;
    vec3 at = normalize(vec3((vec2(cell) + s.xy) / 32.0 - 1.0, side));
    at = axis == 0 ? at.zxy : axis == 1 ? at.yzx : at;
    vec2 px = toPixels(g - at, jx, jy);
    float light = exp(0.5 * (4.0 - (1.0 - s.z) * 9.5)) * lens * finePixel();   // magnitudes, with the huge real range narrowed
    float wide = 1.0 + min(light * 0.45, 2.0);
    float warm = s.w * 2.4 - 0.4;                                 // B-V colour index
    vec3 tint = warm < 0.5 ? mix(vec3(0.62, 0.76, 1.0), vec3(1.0, 0.97, 0.94), smoothstep(-0.3, 0.5, warm))
                           : mix(vec3(1.0, 0.97, 0.94), vec3(1.0, 0.66, 0.38), smoothstep(0.5, 1.8, warm));
    c += tint * light * exp(-dot(px, px) * 2.2 / wide);
  }
  return c * fade;
}

vec3 sky(vec3 dir, vec3 jx, vec3 jy) {
  vec3 g = GALAXY * dir;
  jx = GALAXY * jx;
  jy = GALAXY * jy;
  vec3 photo = skyPhoto(g, jx, jy);
  float milky = min(9.0 * dot(photo, vec3(0.333)), 3.0);
  return photo * 0.55 + realStars(g, jx, jy) * uSkyOn
       + faintStars(g, jx, jy, 60.0, 0.05, milky) * 0.9
       + faintStars(g, jx, jy, 130.0, 0.08, milky) * 0.6
       + faintStars(g, jx, jy, 260.0, 0.08, milky) * 0.4;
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

// The gas circles faster further in, so any pattern is wound up ever tighter. Two copies take turns: each is carried along
// for FLOW_T seconds, and is swapped for a fresh one while only the other shows.
const float FLOW_T = 18.0;
const float LOG_SPAN = 1.4663371;   // log(DISK_OUT / DISK_IN)
const vec3 DISK_MEAN = vec3(0.27, 0.46, 0.56);   // of the texture
const vec3 DISK_SCALE = vec3(3.0, 2.0, 1.0);     // undoes the scaling in disk.frag.glsl

// r: brightness, g: thickness, b: heat of the gas at p (x, z). dx, dy: how far p moves per pixel.
vec3 diskDetail(vec2 p, float r, vec2 dx, vec2 dy) {
  float r2 = r * r;
  vec2 turn = vec2(p.x * dx.y - p.y * dx.x, p.x * dy.y - p.y * dy.x) / r2;
  vec2 out_ = vec2(dot(p, dx), dot(p, dy)) / r2;                  // change of log(r)
  float speed = 5.4 / (r * sqrt(r));
  float angle = atan(p.y, p.x), v = log(r / DISK_IN) / LOG_SPAN;
  float t = uTime / FLOW_T;
  vec3 mean = vec3(0.0);
  float weight = 0.0;
  for (int i = 0; i < 2; i++) {
    float at = t + 0.5 * float(i);
    float age = 4.0 + FLOW_T * fract(at);
    float w = 1.0 - abs(2.0 * fract(at) - 1.0);
    vec2 g = (turn - 1.5 * speed * age * out_) / (2.0 * PI);      // the winding squeezes the pattern: blur accordingly
    float u = (angle + speed * age) / (2.0 * PI) + 0.381966 * floor(at) + 0.5 * float(i);
    mean += w * (textureGrad(uDisk, vec2(u, v), vec2(g.x, out_.x / LOG_SPAN), vec2(g.y, out_.y / LOG_SPAN)).rgb - DISK_MEAN);
    weight += w * w;
  }
  // two patterns averaged would look flat: keep the contrast (but no holes)
  return max(DISK_MEAN + mean / sqrt(weight), vec3(0.055, 0.16, 0.0)) * DISK_SCALE;
}

// Sparks: small dense clumps, thousands of them. Each narrow lane turns as a whole, so they are never wound up; each one
// glows up and dies down.
float sparks(vec2 p, float r, vec2 dx, vec2 dy, float lanes, float share) {
  float lane = floor(log(r / DISK_IN) / LOG_SPAN * lanes);
  float mid = DISK_IN * exp((lane + 0.5) / lanes * LOG_SPAN);
  float cells = floor(lanes * 1.6);
  float along = fract((atan(p.y, p.x) + 5.4 / (mid * sqrt(mid)) * uTime) / (2.0 * PI)) * cells;
  vec2 id = vec2(floor(along), lane + 101.0 * lanes);
  float h = hash12(id);
  if (h > share) return 0.0;
  float size = LOG_SPAN / lanes * mid;                             // width of a lane [r_s]
  float px = sqrt(max(dot(dx, dx), dot(dy, dy)));
  float seen = 1.0 - smoothstep(0.35, 0.9, px / size);
  if (seen <= 0.0) return 0.0;
  float a = hash12(id + 7.7), b = hash12(id + 19.1);
  vec2 off = vec2((fract(along) - 0.5 - 0.3 * (a - 0.5)) * 2.0 * PI * mid / cells,
                  r - mid - 0.4 * size * (b - 0.5));               // along and across the flow [r_s]
  float wide = max(size * 0.09, 0.45 * px), len = max(size * 0.45, 0.6 * px);
  float life = 0.5 + 0.5 * sin(uTime * (0.35 + 0.5 * a) + 40.0 * b);
  return seen * life * life * (0.3 + a * a) * (size * 0.09 / wide) * exp(-off.x * off.x / (len * len) - off.y * off.y / (wide * wide)) * 1.1;
}

// Emission + opacity where a ray crosses the disk plane at point p, travelling along rayDir.
// dx, dy = how far p moves per pixel; `lens` 0..1 = how strongly the ray was bent on its way here.
#ifdef FALL
// How much of the camera's own colour shift is shown (x = light's energy as seen / energy far away). The true range,
// about 0.2 to 40, would be black and blinding: this keeps 0.5 near 0.7, 1 at 1, and levels off below 1.9.
float shownShift(float x) { return 1.9 * x / (x + 0.9); }

// 0 while the show takes over from the everyday scene (uFallB = 0: both must look the same), 1 once the fall is under way.
float underWay() { return smoothstep(0.0, 0.2, uFallB); }

// Here rayDir is the ray's velocity as traced (not normalized) and E its energy far away.
vec4 diskSample(vec3 p, vec3 rayDir, vec2 dx, vec2 dy, float lens, float E) {
#else
vec4 diskSample(vec3 p, vec3 rayDir, vec2 dx, vec2 dy, float lens) {
#endif
  float r = length(p.xz);
  if (r < DISK_IN || r > DISK_OUT) return vec4(0.0);

  vec3 gas = diskDetail(p.xz, r, dx, dy);
  float spark = sparks(p.xz, r, dx, dy, 50.0, 0.3) + sparks(p.xz, r, dx, dy, 130.0, 0.4);
  float streaks = gas.r + spark;

  // temperature falls with radius (thin-disk T ∝ r^-3/4)
  float temp = pow(DISK_IN / r, 0.75);
  float warm = temp * (0.8 + 0.36 * gas.b) + 0.1 * spark;

  // Doppler beaming. Orbital speed β = √(0.5/(r-1)) (c = 1, r_s = 1); gas orbits clockwise seen from +y,
  // so the side at -x moves toward the camera.
#ifdef FALL
  // Exact: photon's angular momentum in the gas's sense (it flies along -rayDir) times the gas's angular speed.
  float spin = sqrt(0.5 / (r * r * r)) * dot(vec3(p.z, 0.0, -p.x), -rayDir) / E;
  float usual = sqrt(0.5 / (r - 1.0)) * dot(normalize(vec3(p.z, 0.0, -p.x)), -normalize(rayDir));   // the everyday scene's
  float delta = mix(1.0, sqrt((r - 1.5) / (r - 1.0)) / (1.0 - mix(usual, spin, underWay())), uDoppler);
  float mine = shownShift(1.0 / E);
#else
  float beta = sqrt(0.5 / (r - 1.0));
  vec3 vel = normalize(vec3(p.z, 0.0, -p.x));
  float cosT = dot(vel, -rayDir);                   // -rayDir points toward the observer
  float gamma = 1.0 / sqrt(1.0 - beta * beta);
  float delta = mix(1.0, 1.0 / (gamma * (1.0 - beta * cosT)), uDoppler);
#endif
  delta = mix(delta, 1.0 + 0.25 * (delta - 1.0), uCinema);   // film look: beaming mostly evened out
#ifdef FALL
  float shift = delta * sqrt(1.0 - 1.0 / r) * mine;
#else
  float grav = sqrt(max(1.0 - uGravity / r, 0.0));  // gravitational redshift (off when gravity is off)
  float shift = delta * grav;
#endif

  float edge = smoothstep(DISK_IN, DISK_IN + 0.6, r) * (1.0 - smoothstep(DISK_OUT - 4.5, DISK_OUT, r));
  float intensity = pow(shift, 3.0) * temp * streaks * edge;
#ifdef FALL
  intensity /= mine * sqrt(mine);                   // the camera's own shift is let into the colour more than the brightness
#endif
  vec3 col = heat(warm * shift * 1.05) * intensity * 2.15;
  float alpha = clamp(edge * (0.55 + 0.45 * temp) * (gas.g + spark), 0.0, 0.95);
  if (uCinema > 0.0) {
    // white-hot over most of the disk, warm orange only at the outer rim; brightness falls off faster outward
    float tf = pow(DISK_IN / r, 1.15);
    vec3 hot = mix(vec3(1.0, 0.93, 0.8), vec3(1.0, 0.5, 0.16), smoothstep(5.0, 12.0, r));
    vec3 cine = hot * pow(shift, 2.0) * tf * streaks * edge * 1.25;
    cine *= 1.0 - lens * smoothstep(3.5, 7.0, r);   // film look: the lensed halo is a thin bright arc, not a wide wash
    col = mix(col, cine, uCinema);
    alpha = mix(alpha, clamp(edge * (0.4 + 0.5 * tf) * (gas.g + spark), 0.0, 0.92) * (1.0 - lens * smoothstep(3.5, 7.0, r)), uCinema);
  }
#ifdef FALL
  // exposure turned down on the way in, blue most: so close, the disk would bleach to white
  col *= mix(vec3(1.0), mix(vec3(0.6, 0.42, 0.26), vec3(0.5, 0.45, 0.38), uCinema), smoothstep(0.1, 0.6, uFallB));
#endif
  return vec4(col, alpha);
}

// ---------- light rays ----------
struct Ray {
  vec3 hit1, hit2; // where it crosses the disk's plane (no arrays: D3D cannot write to them in this loop)
  vec3 way1, way2; // its velocity there
  int hits;
  vec3 dir;        // where it goes in the end
  bool free;       // it does go somewhere: the hole did not catch it
};

// Follows a ray round the hole. A ray stays in one plane, so its whole path is u(a): u = 1/r, a = the angle travelled round
// the hole, u'' = 1.5 g u^2 - u (exact for a non-rotating hole, inside the horizon too). Steps in the angle are long where
// steps in space would be many, and one always ends exactly on the disk's plane.
Ray follow(vec3 pos, vec3 vel, float g) {
  Ray ray;
  ray.hits = 0;
  ray.free = false;
  ray.hit1 = ray.hit2 = ray.way1 = ray.way2 = vec3(0.0);
  vec3 e1 = normalize(pos);
  float in_ = dot(vel, e1);
  vec3 across = vel - in_ * e1;
  float side = max(length(across), 1e-5);
  vec3 e2 = across / side;
  float h = side * length(pos);
  float u = 1.0 / length(pos), w = -in_ / h, a = 0.0;
  float next = mod(atan(-e1.y, e2.y), PI);
  if (next < 1e-4) next += PI;
  for (int i = 0; i < 48; i++) {
    float step_ = min(0.3, 0.5 * (u + 0.2) / max(abs(w), 1e-4));
    if (u > 1.0) step_ *= 0.3;                                    // inside the horizon the path turns sharply
    bool plane = a + step_ >= next;
    if (plane) step_ = next - a;
    float k = 0.5 * step_;
    float a1 = (1.5 * g * u - 1.0) * u;
    float u2 = u + k * w, w2 = w + k * a1, a2 = (1.5 * g * u2 - 1.0) * u2;
    float u3 = u + k * w2, w3 = w + k * a2, a3 = (1.5 * g * u3 - 1.0) * u3;
    float u4 = u + step_ * w3, w4 = w + step_ * a3, a4 = (1.5 * g * u4 - 1.0) * u4;
    u += step_ / 6.0 * (w + 2.0 * (w2 + w3) + w4);
    w += step_ / 6.0 * (a1 + 2.0 * (a2 + a3) + a4);
    a += step_;
    if (u <= 0.0) {                                               // past "infinitely far away": step back to it
      a -= atan(u / w);
      ray.free = true;
      break;
    }
    if (u > 1.0 && w > 0.0) break;
    if (plane) {
      vec3 at = e1 * cos(a) + e2 * sin(a), on = e2 * cos(a) - e1 * sin(a);
      vec3 way = h * (u * on - w * at);
      if (ray.hits == 0) { ray.hit1 = at / u; ray.way1 = way; next += PI; }
      else { ray.hit2 = at / u; ray.way2 = way; next = 1e3; }
      ray.hits++;
    }
  }
  ray.dir = e1 * cos(a) + e2 * sin(a);
  return ray;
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

#ifdef FALL
// ---------- the view while falling ----------
// Units r_s = c = 1. A ray seen in direction d by the falling camera starts, traced backwards, with velocity
// d + uFallB * outward; the bending law is then exact, inside the horizon too.
// All edge tests use psi, the angle from straight in, because the impact parameter folds over at r = 1.5.

const float B_CRIT = 2.598076;

// Angle between straight in and the edge of the black circle (same formula as shadowEdge() in physics/infall.ts).
float edgeAngle() {
  float side = B_CRIT * uFallB;
  float spread = acos(min(1.0, B_CRIT / length(vec2(uDist, side))));
  return atan(uDist, side) + (uDist > 1.5 ? -spread : spread);
}

vec3 outward() {
  return vec3(cos(uElev) * sin(uAzim), sin(uElev), cos(uElev) * cos(uAzim));
}

vec3 fallDir(vec2 frag) {
  vec2 uv = (frag - uCenter) / (0.5 * uResolution.y);
  return normalize(uLook * vec3(uv * uTanHalf, 1.0));
}

float psiAt(vec3 d) {
  vec3 o = outward();
  return atan(length(cross(d, o)), -dot(d, o));
}

// Distance from the edge of the black circle for the ring and its glow. At first b - b_c as in trace(); then psi - edge
// times a length, never below 8, so that both stay thin when the hole fills the view.
float gapAt(vec3 d, float edge) {
  float psi = psiAt(d);
  float b = uDist * sin(psi) / max(1.0 + uFallB * dot(d, outward()), 1e-3);
  float angle = (psi - edge) * max(length(vec2(uDist, B_CRIT * uFallB)), 8.0);
  return mix(b - B_CRIT, angle, underWay());
}

vec3 fallSky(vec3 dir, vec3 jx, vec3 jy, float E) {
  vec3 c = sky(dir, jx, jy);
  float bandY = dir.y * 2.6 + 0.35 * dir.x;
  float band = exp(-bandY * bandY * 4.0);
  // Starlight too faint to show normally: squeezed and blueshifted it grows into a bright band (toned down a lot).
  float cloud = vnoise3(dir * 3.0) * 0.6 + vnoise3(dir * 7.0 + 5.0) * 0.4;
  float boost = max(1.0 / (E * E * E * E) - 1.0, 0.0);
  c += vec3(0.8, 0.88, 1.0) * (0.25 + 0.75 * band) * (0.4 + 1.2 * cloud) * 0.42 * (1.0 - exp(-0.0025 * boost));
  return c * pow(vec3(shownShift(1.0 / E)), vec3(1.0, 1.7, 2.5));   // redder and dimmer behind, bluer near the edge
}

void main() {
  float edge = edgeAngle();
  vec3 d = fallDir(gl_FragCoord.xy);
  vec3 o = outward();
  float psi = psiAt(d);
  float gap = gapAt(d, edge);
  float px = max(fwidth(gap), 1e-4);
  float E = max(1.0 + uFallB * dot(d, o), 1e-3);                 // light's energy far away / energy seen
  vec3 vel = d + uFallB * o;
  Ray ray = follow(uDist * o, vel, 1.0);
  vec2 dx[2] = vec2[2](dFdx(ray.hit1.xz), dFdx(ray.hit2.xz));
  vec2 dy[2] = vec2[2](dFdy(ray.hit1.xz), dFdy(ray.hit2.xz));
  vec3 hit[2] = vec3[2](ray.hit1, ray.hit2), way[2] = vec3[2](ray.way1, ray.way2);
  vec3 jx = dFdx(ray.dir), jy = dFdy(ray.dir);

  vec3 col = vec3(0.0);
  float trans = 1.0;
  if (psi > edge || uDist > DISK_IN) {                            // else black, and no disk in front of it
    vec3 start = normalize(vel);
    for (int i = 0; i < 2; i++) {
      if (i >= ray.hits) break;
      float bend = acos(clamp(dot(start, normalize(way[i])), -1.0, 1.0));
      vec4 g = diskSample(hit[i], way[i], dx[i], dy[i], smoothstep(0.7, 1.5, bend), E);
      col += trans * g.rgb * g.a;
      trans *= 1.0 - g.a;
    }
  }

  // Ring and glow as in the everyday scene.
  float cov = smoothstep(-0.5, 0.5, gap / px);
  float w0 = mix(0.06, 0.035, uCinema);
  float wRing = max(w0, 0.7 * px);
  float ring = exp(-gap * gap / (wRing * wRing)) * (w0 / wRing);
  float x = dot(d, normalize(cross(-o, vec3(0.0, 1.0, 0.0)))) / max(sin(psi), 1e-4);
  float side = mix(1.0 - 0.45 * smoothstep(-0.6, 0.6, x), 0.9, uCinema);
  col += trans * cov * mix(vec3(1.0, 0.8, 0.58), vec3(1.0, 0.95, 0.88), uCinema) * ring * side * 1.35;
  col += trans * cov * vec3(1.0, 0.62, 0.34) * mix(0.07, 0.025, uCinema) * exp(-max(gap, 0.0) * 1.2) * side;
  if (ray.free) col += trans * cov * fallSky(ray.dir, jx, jy, E);

  col = pow(aces(col * mix(1.1, 0.9, uCinema)), vec3(1.0 / 2.2));
  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) - 0.5;
  col += g * uGrain * (0.35 + 0.65 * dot(col, vec3(0.333)));
  outColor = vec4(col * uFallFade, 1.0);
}
#else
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

#ifdef STAR
// Follows a ray through the torn star and its gas, step by step; the disk's light (seen[], already worked out) is put in
// where the ray passes it.
void through(vec3 pos, vec3 dir, vec4 seen[2], int hits, inout vec3 col, inout float trans, inout vec4 halo) {
  vec3 vel = dir;
  float h2 = dot(cross(pos, vel), cross(pos, vel));
  float path = 0.0;      // distance travelled, for the pixel footprint
  int crossed = 0;
  bool met = false;      // the star's surface counts once per ray, however many steps are inside it
  for (int i = 0; i < 400; i++) {
    if (i >= uSteps) break;
    float r = length(pos);
    // adaptive step: fine near the hole, coarse far away
    float dt = min(mix(0.05, 0.12, clamp((r - 3.0) / 12.0, 0.0, 1.0)) * r, 6.0);
    vec3 prev = pos;
    pos += 0.5 * dt * vel;
    float m2 = dot(pos, pos);
    vel -= 1.5 * uGravity * h2 * dt * pos / (m2 * m2 * sqrt(m2));   // uGravity scales how much light bends
    pos += 0.5 * dt * vel;
    path += dt;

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
    if (prev.y * pos.y < 0.0 && crossed < hits) {
      vec4 d = seen[crossed++];
      col += trans * d.rgb * d.a;
      trans *= 1.0 - d.a;
      if (trans < 0.02) break;
    }
    r = length(pos);
    if (r < 1.0 || r > ESCAPE_R && dot(pos, vel) > 0.0) break;
  }
}
#endif

void main() {
  vec2 uv;
  vec3 dir = rayDirAt(gl_FragCoord.xy, uv);
  vec3 cam = camPos();
  float b = length(cross(cam, dir));                              // impact parameter: the same along the whole path
  float pxB = fwidth(b);
  Ray ray = follow(cam, dir, uGravity);
  // How far everything moves from pixel to pixel: exact, with all the bending in it.
  vec2 dx[2] = vec2[2](dFdx(ray.hit1.xz), dFdx(ray.hit2.xz));
  vec2 dy[2] = vec2[2](dFdy(ray.hit1.xz), dFdy(ray.hit2.xz));
  vec3 hit[2] = vec3[2](ray.hit1, ray.hit2), way[2] = vec3[2](ray.way1, ray.way2);
  vec3 jx = dFdx(ray.dir), jy = dFdy(ray.dir);

  vec3 col = vec3(0.0);
  float trans = 1.0;     // remaining transparency along the ray
  vec4 seen[2] = vec4[2](vec4(0.0), vec4(0.0));
  for (int i = 0; i < 2; i++) {
    if (i >= ray.hits) break;
    vec3 on = normalize(way[i]);
    float bend = acos(clamp(dot(dir, on), -1.0, 1.0));           // total deflection
    vec4 d = diskSample(hit[i], on, dx[i], dy[i], smoothstep(0.7, 1.5, bend));
#ifdef STAR
    d.a *= uDiskOn;
    d.rgb *= pow(vec3(1.0, 0.4, 0.1), vec3(1.0 - uDiskOn));     // cools through amber as it steps back, and re-lights the same way
    d.rgb *= 1.0 + (uDiskGain - 1.0) / (1.0 + 4.0 * d.r) * vec3(1.0, 0.78, 0.5);   // the flare: golden, and strongest where the disk is dim, so the bright side does not clip to white
    seen[i] = d;
#else
    col += trans * d.rgb * d.a;
    trans *= 1.0 - d.a;
#endif
  }
#ifdef STAR
  vec4 halo = vec4(1.0, 0.0, 0.0, 1e3);   // where the ray came closest to the star, and how close (its corona)
  if (uStarOn > 0.0 || uGasOn > 0.0) through(cam, dir, seen, ray.hits, col, trans, halo);
  else for (int i = 0; i < 2; i++) {
    col += trans * seen[i].rgb * seen[i].a;
    trans *= 1.0 - seen[i].a;
  }
#endif

  // Photon ring: rays whose impact parameter b is just above the critical b_c skimmed the photon sphere and circled
  // the hole before escaping. b is conserved, so the ring is exact and smooth. Only the outer side of the edge exists
  // (the analytic coverage cov rises from 0 to 1 across one pixel), so captured and escaped rays agree on the edge.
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
  if (ray.free) col += trans * cov * sky(ray.dir, jx, jy);

  col = aces(col * mix(1.1, 0.9, uCinema));
  col = pow(col, vec3(1.0 / 2.2));

  // film grain (animated, luminance-weighted so blacks stay black-ish)
  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) - 0.5;
  col += g * uGrain * (0.35 + 0.65 * dot(col, vec3(0.333)));

  outColor = vec4(col, 1.0);
}
#endif
