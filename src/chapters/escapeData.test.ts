/**
 * Tests for Chapter 1's comparison objects: the numbers the story quotes must come out of the physics.
 */

import { describe, expect, it } from "vitest";
import { C } from "../physics/constants";
import { ESCAPE_OBJECTS, escapeFraction } from "./escapeData";

const get = (id: string) => ESCAPE_OBJECTS.find((o) => o.id === id)!;

describe("escapeFraction", () => {
  it("Earth ≈ 11.2 km/s", () =>
    expect((escapeFraction(get("earth")) * C) / 1000).toBeCloseTo(11.19, 1));
  it("the Sun ≈ 618 km/s, about 0.2% of c", () => {
    expect((escapeFraction(get("sun")) * C) / 1000).toBeCloseTo(617.5, 0);
    expect(escapeFraction(get("sun"))).toBeCloseTo(0.00206, 4);
  });
  it("a white dwarf is a few percent of c, a neutron star more than half", () => {
    expect(escapeFraction(get("whiteDwarf"))).toBeGreaterThan(0.01);
    expect(escapeFraction(get("whiteDwarf"))).toBeLessThan(0.05);
    expect(escapeFraction(get("neutronStar"))).toBeGreaterThan(0.5);
    expect(escapeFraction(get("neutronStar"))).toBeLessThan(0.7);
  });
  it("a black hole is exactly the speed of light at its horizon", () => {
    expect(escapeFraction(get("blackHole"))).toBeCloseTo(1, 10);
  });
  it("gets steadily harder to escape, in the order the chapter lists them", () => {
    const f = ESCAPE_OBJECTS.map(escapeFraction);
    expect([...f].sort((a, b) => a - b)).toEqual(f);
  });
});
