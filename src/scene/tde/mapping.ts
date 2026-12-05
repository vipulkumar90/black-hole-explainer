/**
 * Sim coordinates -> scene coordinates for the tidal-disruption show. Pure functions, tested in mapping.test.ts.
 *
 * Sim frame (physics/tdeSim.ts): the star's orbit lies in the sim x-y plane, periapsis on +x, moving +y there, so its
 * angular momentum r x v points along sim +z. Lengths are in r_s.
 *
 * Scene frame (blackhole.frag.glsl, starPlacement.ts): y is up, the disk lies in the x-z plane, z points toward the
 * default camera. The shader's disk pattern is at swirl = phi + t * omega with phi = atan2(z, x): a feature of constant
 * swirl has phi decreasing with time, so the gas orbits toward DECREASING atan2(z, x). From +x that is toward -z, and
 * the disk's angular momentum r x v points along scene +y. "Prograde with the disk" therefore means L along +y.
 *
 * The map is three proper rotations (determinant +1, so it never mirrors the orbit into a retrograde one):
 *   1. base: (x, y, z) -> (x, z, -y): turns sim +z (L) into scene +y;
 *   2. yaw about the scene y axis, chosen so the start point lies in a wanted direction (atan2(z, x) = START_PHI);
 *   3. tilt about the scene x axis, so the orbit plane is a few degrees off the disk plane (more natural than exactly flat).
 */

export const DEG = Math.PI / 180

/** Where the star starts, as atan2(z, x) of the scene position: behind the hole (z < 0) and to the left (x < 0). */
export const START_PHI = -130 * DEG
/** Tilt of the orbit plane against the disk plane [rad]. 42 degrees lifts the start (behind the hole) up and drops periapsis (in front)
 * below the hole, which keeps the star clear of the shadow and inside the frame at the default camera (see mapping.test.ts). */
export const TILT = 42 * DEG

export type Mapping = { yaw: number; tilt: number }

/** The yaw that puts the sim point `simStart` at atan2(z, x) = phi in the scene (before the tilt, which keeps x). */
export function yawForStart(simStart: ArrayLike<number>, phi = START_PHI): number {
  // after the base rotation the point is (x, z, -y): its azimuth is atan2(-y, x)
  return phi - Math.atan2(-simStart[1], simStart[0])
}

/** One point (or vector: the map is linear) sim -> scene. `out` may be the same array as the input. */
export function simToScene(
  x: number,
  y: number,
  z: number,
  m: Mapping,
  out: ArrayLike<number> & { [i: number]: number },
  o = 0,
): void {
  // 1. base
  const bx = x
  const by = z
  const bz = -y
  // 2. yaw: rotate (x, z) by m.yaw so atan2(z, x) grows by m.yaw
  const cy = Math.cos(m.yaw)
  const sy = Math.sin(m.yaw)
  const yx = bx * cy - bz * sy
  const yz = bx * sy + bz * cy
  // 3. tilt about x by m.tilt
  const ct = Math.cos(m.tilt)
  const st = Math.sin(m.tilt)
  out[o] = yx
  out[o + 1] = by * ct - yz * st
  out[o + 2] = by * st + yz * ct
}

/** Maps n sim positions (Float64Array, 3 per particle) into a Float32Array of scene positions. */
export function mapPositions(sim: ArrayLike<number>, n: number, m: Mapping, out: Float32Array): void {
  const cy = Math.cos(m.yaw)
  const sy = Math.sin(m.yaw)
  const ct = Math.cos(m.tilt)
  const st = Math.sin(m.tilt)
  for (let i = 0; i < n; i++) {
    const bx = sim[3 * i]
    const by = sim[3 * i + 2]
    const bz = -sim[3 * i + 1]
    const yx = bx * cy - bz * sy
    const yz = bx * sy + bz * cy
    out[3 * i] = yx
    out[3 * i + 1] = by * ct - yz * st
    out[3 * i + 2] = by * st + yz * ct
  }
}
