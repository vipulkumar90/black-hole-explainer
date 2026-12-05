#version 300 es
// Procedural Sun-like star: granulated sphere + limb darkening + sunspots + active regions
// + limb prominences + corona. Constants marked [starLook] mirror src/scene/starLook.ts.
precision highp float;

in vec2 vOff;          // offset from the star centre, in star radii (disc is |vOff| < 1)
out vec4 outColor;     // premultiplied alpha

uniform float uTime;       // seconds
uniform float uRadiusPx;   // star radius in pixels (scales the detail)
uniform float uIntensity;  // brightness multiplier
uniform vec4 uMask;        // optional hole: (cx, cy, radius, softness) in framebuffer px
uniform float uMaskOn;     // 1 = apply uMask

// ---- hash / noise (deterministic; no hidden randomness) ----
float hash13(vec3 p) {
  vec3 p3 = fract(p * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 grad3(vec3 i) { // pseudo-random unit gradient per lattice point
  return normalize(vec3(hash13(i), hash13(i + 17.1), hash13(i + 43.7)) * 2.0 - 1.0 + 1e-4);
}
float vn(vec3 p) { // smooth gradient (Perlin) noise remapped to ~0..1; no blocky axis-aligned look
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(grad3(i), f);
  float n100 = dot(grad3(i + vec3(1,0,0)), f - vec3(1,0,0));
  float n010 = dot(grad3(i + vec3(0,1,0)), f - vec3(0,1,0));
  float n110 = dot(grad3(i + vec3(1,1,0)), f - vec3(1,1,0));
  float n001 = dot(grad3(i + vec3(0,0,1)), f - vec3(0,0,1));
  float n101 = dot(grad3(i + vec3(1,0,1)), f - vec3(1,0,1));
  float n011 = dot(grad3(i + vec3(0,1,1)), f - vec3(0,1,1));
  float n111 = dot(grad3(i + vec3(1,1,1)), f - vec3(1,1,1));
  float n = mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
                mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
  return clamp(n * 0.95 + 0.5, 0.0, 1.0);
}
// Evolving noise: cross-fade between two independent slices of time, so granules "boil" in place.
float vnT(vec3 p, float t) {
  float s = floor(t), k = smoothstep(0.0, 1.0, fract(t));
  vec3 o = vec3(37.1, 17.7, 53.3);
  return mix(vn(p + o * s), vn(p + o * (s + 1.0)), k);
}

// ---- colour ramp [starLook] ----
vec3 ramp(float t) {
  const float T[7] = float[7](0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.25);
  const vec3 C[7] = vec3[7](vec3(0.05,0.0,0.0), vec3(0.35,0.04,0.0), vec3(0.75,0.18,0.02),
    vec3(1.0,0.42,0.06), vec3(1.0,0.65,0.22), vec3(1.0,0.85,0.55), vec3(1.0,0.96,0.85));
  t = clamp(t, 0.0, 1.25);
  vec3 c = C[0];
  for (int i = 1; i < 7; i++) c = t > T[i-1] ? mix(C[i-1], C[i], clamp((t - T[i-1]) / (T[i] - T[i-1]), 0.0, 1.0)) : c;
  return c;
}
// Limb darkening law [starLook]: 1 - 0.35 (1-mu) - 0.05 (1-mu)^2 (rim keeps 60%)
float limb(float mu) { float d = 1.0 - mu; return 1.0 - 0.35 * d - 0.05 * d * d; }
// Corona falloff [starLook]
float coronaBase(float r) {
  return 0.6 * exp(-(r - 1.0) * 2.6) * (1.0 - smoothstep(2.3, 3.1, r));
}

// Detail fade: an octave of f cycles per radius is dropped before it gets finer than ~3 px.
float detail(float f) { return 1.0 - smoothstep(0.12, 0.36, f / uRadiusPx); }

// A sunspot / active region: soft blob around unit vector c on the sphere; returns 0..1 (1 at centre).
float blob(vec3 p, vec3 c, float size) {
  float d = acos(clamp(dot(p, normalize(c)), -1.0, 1.0));
  return 1.0 - smoothstep(0.0, size, d);
}

// Animated cellular (Worley) noise: returns (F1, F2-F1, cellId 0..1). Feature points wander with time,
// so cells slowly shift; each cell also brightens and fades on its own phase.
vec3 worley(vec3 p, float t) {
  vec3 ip = floor(p), fp = fract(p);
  float f1 = 8.0, f2 = 8.0, id = 0.0;
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec3 g = vec3(float(i), float(j), float(k));
    vec3 c = ip + g;
    float h = hash13(c);
    vec3 o = vec3(h, hash13(c + 7.3), hash13(c + 19.1));
    o = 0.5 + 0.42 * sin(t * (0.25 + 0.3 * h) + 6.2831 * o); // wandering feature point
    vec3 d = g + o - fp;
    float dd = dot(d, d);
    if (dd < f1) { f2 = f1; f1 = dd; id = h; } else if (dd < f2) f2 = dd;
  }
  return vec3(sqrt(f1), sqrt(f2) - sqrt(f1), id);
}

// Surface brightness (about 0.4..1.3) for a point p on the unit sphere.
float surface(vec3 p, float t) {
  vec3 q = p + 0.05 * (vec3(vn(p * 3.0 + t * 0.02), vn(p * 3.0 + 11.0), vn(p * 3.0 + 23.0)) - 0.5); // gentle warp
  // slow mid-scale mottling
  float mot = vnT(q * 9.0, t * 0.05);
  float b = 0.60 + 0.14 * (mot - 0.5);

  // dense granulation (cell size ~1/60 of the diameter): bright cells, thin dark lanes, cells fade in and out
  // cell frequency follows the on-screen size: cells stay >= ~3.5 px (30 per radius at most);
  // when that would mean fewer than ~6-12 cells per radius, they fade to the smooth mottled mean
  float fG = min(30.0, uRadiusPx / 3.5);
  float gAmp = smoothstep(6.0, 12.0, fG);
  vec3 w = vec3(0.5, 1.0, 0.5);  // neutral cell when the fine scale is below the pixel limit
  if (gAmp > 0.001) w = worley(q * fG, t);
  float lane = 1.0 - smoothstep(0.0, 0.32, w.y); // soft dark lanes
  float life = 0.5 + 0.5 * sin(t * (0.35 + 0.5 * w.z) + 40.0 * w.z); // each cell brightens/fades
  float cell = (0.55 - w.x) * 0.45 + (w.z - 0.5) * 0.14 + (life - 0.5) * 0.12;
  b += gAmp * (cell - 0.13 * lane);
  // larger cells (supergranule-ish) at lower contrast
  float f2 = min(11.0, fG * 0.37);
  float g2Amp = smoothstep(3.0, 6.0, f2) * detail(f2);
  if (g2Amp > 0.001) {
    vec3 w2 = worley(q * f2 + 3.0, t * 0.5);
    b += g2Amp * (0.10 * (w2.z - 0.5) - 0.05 * (1.0 - smoothstep(0.0, 0.2, w2.y)));
  }

  // sunspots: dark umbra inside a lighter penumbra
  float spot = 0.0;
  const vec3 SC[4] = vec3[4](vec3(-0.45, 0.22, 0.86), vec3(0.30, -0.18, 0.94), vec3(-0.10, -0.40, 0.91), vec3(0.62, 0.30, 0.72));
  const float SS[4] = float[4](0.12, 0.09, 0.065, 0.08);
  for (int i = 0; i < 4; i++) {
    float d = blob(p, SC[i], SS[i] * 2.4);
    float u = blob(p, SC[i], SS[i]);
    spot = max(spot, 0.45 * smoothstep(0.0, 0.6, d) + 0.5 * smoothstep(0.3, 0.9, u));
  }
  b *= 1.0 - 0.9 * spot;

  // bright active regions (plage) with a soft bloom, slow flicker and an occasional flare
  const vec3 AC[3] = vec3[3](vec3(-0.35, 0.18, 0.92), vec3(0.45, -0.10, 0.89), vec3(0.05, 0.50, 0.86));
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec3 c = AC[i];
    float a = blob(p, c, 0.30 + 0.05 * fi);
    float flick = 0.8 + 0.2 * sin(t * (0.9 + 0.4 * fi) + fi * 2.1) * sin(t * 0.37 + fi * 4.0);
    float flare = pow(max(0.0, sin(t * 0.21 + fi * 2.5)), 24.0);
    b += a * a * (0.30 * flick + 0.5 * flare) + 0.06 * a;
    b += a * a * a * 0.25 * (w.z - 0.3) * flick; // speckled core
  }
  return b;
}

void main() {
  float r = length(vOff);
  float aa = max(fwidth(r), 1e-4);                 // pixel footprint in radii
  float cover = clamp((1.0 - r) / aa + 0.5, 0.0, 1.0); // analytic limb anti-aliasing
  float t = uTime;
  if (r > 3.1) { outColor = vec4(0.0); return; } // quad corners: nothing here (fwidth already taken)

  vec3 disc = vec3(0.0);
  if (cover > 0.0) {
    float rr = min(r, 0.9999);
    float mu = sqrt(1.0 - rr * rr);
    vec3 n = vec3(vOff / max(r, 1e-4) * rr, mu);   // surface normal = point on the unit sphere
    // slow rotation about a tilted axis
    float a = t * 0.045, ca = cos(a), sa = sin(a);
    vec3 p = vec3(ca * n.x + sa * n.z, n.y, -sa * n.x + ca * n.z);
    const float TILT = 0.25;
    p = vec3(p.x, cos(TILT) * p.y - sin(TILT) * p.z, sin(TILT) * p.y + cos(TILT) * p.z);
    float b = surface(p, t);
    // limb darkening: darker and (through the ramp) redder toward the edge
    float L = limb(mu);
    disc = ramp(b * (0.55 + 0.45 * L) * 1.12); // darker limb mostly shifts colour toward red
    float rim = smoothstep(0.90, 0.985, r); // thin brighter rim just inside the edge
    // limb reddening (SDO look): green/blue fall off toward the rim while red holds, so it stays bright but red
    float red = smoothstep(0.45, 1.0, r);
    disc = mix(disc, vec3(disc.r * 1.08, disc.g * 0.52, disc.b * 0.30), 0.8 * red);
    disc *= 1.0 + 0.10 * rim;
    disc = mix(disc, vec3(disc.r, disc.g * 0.7, disc.b * 0.5), smoothstep(0.955, 0.995, r)); // thin deep-red rim
  }

  // outside: prominences and corona (skipped where the disc is fully opaque)
  vec3 outer = vec3(0.0);
  float outerA = 0.0;
  if (cover < 0.999) {
  float ang = atan(vOff.y, vOff.x + 1e-6); // +1e-6 keeps atan(0,0) defined at the exact centre
  vec2 dir = vec2(cos(ang), sin(ang));
  float h = r - 1.0; // height above the limb

  // corona with a few soft streamers (angular noise via the unit circle: no seam)
  float str = vn(vec3(dir * 1.6, t * 0.03)) * 0.7 + vn(vec3(dir * 3.4 + 5.0, t * 0.05)) * 0.3;
  float cor = coronaBase(max(r, 1.0));
  cor *= 0.55 + 1.1 * str;
  // streamers reach further: add a slower-decaying term along the bright directions
  cor += 0.22 * smoothstep(0.5, 0.85, str) * exp(-max(h, 0.0) * 1.7) * (1.0 - smoothstep(2.3, 3.1, r));
  vec3 corCol = mix(vec3(0.75, 0.07, 0.01), vec3(1.0, 0.38, 0.07), clamp(cor * 1.6, 0.0, 1.0));
  vec3 glow = corCol * cor;

  // prominences: irregular arches (angles off the diagonals, different sizes/heights/brightness), both feet on the limb
  float prom = 0.0;
  const float PC[4] = float[4](0.28, 1.93, 3.47, 5.12);   // centre angles
  const float PS[4] = float[4](0.075, 0.16, 0.105, 0.055); // half angular width
  const float PH[4] = float[4](0.06, 0.17, 0.10, 0.045);   // arch height
  const float PB[4] = float[4](0.85, 1.25, 0.65, 0.95);    // brightness
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float c0 = PC[i] + 0.06 * sin(t * 0.05 + fi * 3.0);
    float span = PS[i] * (1.0 + 0.1 * sin(t * 0.11 + fi));
    float hh = PH[i] * (1.0 + 0.2 * sin(t * 0.17 + fi * 1.7));
    float life = smoothstep(-0.35, 0.35, sin(t * 0.045 * (1.0 + 0.4 * fi) + fi * 2.3)); // slowly rises and fades
    float da = ang - c0; da = da - 6.2831853 * floor(da / 6.2831853 + 0.5);
    float s = da / (2.0 * span) + 0.5;                              // 0..1 between the two feet
    float sc = clamp(s, 0.0, 1.0);
    float skew = 0.85 + 0.3 * sc * (1.0 - fract(fi * 0.5));         // lopsided arch
    float arch = hh * skew * sin(3.14159265 * sc);
    float inside = smoothstep(-0.05, 0.02, s) * (1.0 - smoothstep(0.98, 1.05, s));
    float base = exp(-h * 14.0);                                     // brighter near the limb
    float wdt = 0.02 + 0.05 * hh + 0.02 * (1.0 - sin(3.14159265 * sc));
    float d = h - arch;
    float line = exp(-(d * d) / (wdt * wdt)) * inside;
    float strand = 0.65 + 0.7 * vn(vec3(s * 8.0 + fi * 5.0, h * 45.0, t * 0.3));
    float pulse = 0.85 + 0.15 * sin(t * 0.4 + fi * 2.0);
    prom += PB[i] * life * line * strand * pulse * (0.8 + 1.8 * base);
    float under = (1.0 - smoothstep(0.0, arch + 1e-3, h)) * inside * step(0.0, h);
    prom += PB[i] * life * 0.35 * under * base * strand;            // plasma haze under the arch
  }
  // small spicule flames along the edge
  float sp = vn(vec3(ang * 26.0, 1.0, t * 0.35));
  // two small wisp clusters where the flames are taller and denser
  float w1 = ang - (0.95 + 0.1 * sin(t * 0.08)); w1 -= 6.2831853 * floor(w1 / 6.2831853 + 0.5);
  float w2 = ang - (4.35 + 0.1 * sin(t * 0.06 + 1.0)); w2 -= 6.2831853 * floor(w2 / 6.2831853 + 0.5);
  float wisp = exp(-w1 * w1 / 0.02) + 0.8 * exp(-w2 * w2 / 0.035);
  float fh = (0.008 + 0.022 * sp * sp) * (1.0 + 2.2 * wisp);
  prom += 0.6 * smoothstep(0.45 - 0.12 * wisp, 0.62 - 0.12 * wisp, sp) * (1.0 - smoothstep(0.0, fh, h)) * step(0.0, h) * (0.6 + 0.4 * vn(vec3(ang * 90.0, h * 40.0, t * 0.6)));
  prom = clamp(prom, 0.0, 1.6) * (1.0 - smoothstep(0.0, 0.01, -h)); // only outside the disc
  vec3 promCol = mix(vec3(1.0, 0.30, 0.05), vec3(1.0, 0.62, 0.22), clamp(prom * 0.7, 0.0, 1.0)) * prom;

  outer = (glow + promCol * 0.9) * uIntensity;
  outerA = clamp(dot(glow, vec3(0.6, 0.3, 0.1)) * 0.9 + prom * 0.5, 0.0, 1.0); // glow is mostly additive
  outerA *= (1.0 - smoothstep(2.3, 3.1, r));

  }

  // composite: disc over (corona + prominences); premultiplied
  vec3 rgb = disc * uIntensity * cover + outer * (1.0 - cover);
  float alpha = cover + (1.0 - cover) * outerA;
  if (uMaskOn > 0.5) { // soft circular hole (e.g. the black hole's shadow): fades the star out, anti-aliased
    float m = clamp((length(gl_FragCoord.xy - uMask.xy) - uMask.z) / max(uMask.w, 1e-3) + 0.5, 0.0, 1.0);
    rgb *= m; alpha *= m;
  }
  // dither to avoid banding in the smooth glow
  float dn = hash13(vec3(gl_FragCoord.xy, fract(t * 7.0) * 10.0)) - 0.5;
  rgb += dn * (1.5 / 255.0) * alpha;
  outColor = vec4(max(rgb, 0.0), alpha);
}
