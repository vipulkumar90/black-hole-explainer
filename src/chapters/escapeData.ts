/**
 * Data and maths for Chapter 1 (escape velocity): the objects you can compare.
 * Escape speed comes from src/physics/blackHole.ts; radii and masses are round, textbook values and the
 * text calls them "about". The black hole is the Sun squeezed to its own Schwarzschild radius.
 */

import { C, M_EARTH, M_SUN, R_EARTH, R_SUN } from "../physics/constants";
import { escapeVelocity, schwarzschildRadius } from "../physics/blackHole";

export type EscapeObject = { id: string; mass: number; radius: number };

export const ESCAPE_OBJECTS: readonly EscapeObject[] = [
  { id: "earth", mass: M_EARTH, radius: R_EARTH },
  { id: "sun", mass: M_SUN, radius: R_SUN },
  { id: "whiteDwarf", mass: M_SUN, radius: R_EARTH }, // the Sun's mass in an Earth-sized ball
  { id: "neutronStar", mass: 1.4 * M_SUN, radius: 12e3 }, // typical: 1.4 M☉ within ~12 km
  { id: "blackHole", mass: M_SUN, radius: schwarzschildRadius(M_SUN) }, // the Sun at its own horizon
];

/** Escape speed from the object's surface as a fraction of the speed of light (1 = light itself). */
export function escapeFraction(o: EscapeObject): number {
  return escapeVelocity(o.mass, o.radius) / C;
}
