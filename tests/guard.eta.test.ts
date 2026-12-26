import { describe, expect, it } from "vitest";
import {
  computeCityCentroid,
  estimateDeliveryEtaMinutes,
  haversineKm,
} from "../src/guard/eta.js";

describe("guard/eta", () => {
  it("matches 3 hand-computed deterministic ETA cases", () => {
    // Case 1: 0 km distance -> travel = round(0 * 2.5) + 5 = 5; prep 10 -> ETA 15
    const same = { lat: 12.9716, lng: 77.5946 };
    expect(haversineKm(same, same)).toBe(0);
    expect(estimateDeliveryEtaMinutes(10, same, same)).toBe(15);

    // Case 2: R001 (13.04221, 77.61355) to central Bengaluru (12.9716, 77.5946)
    // Haversine distance = 8.1155 km -> round(20.289) + 5 = 25; prep 10 -> ETA 35
    const r001 = { lat: 13.04221, lng: 77.61355 };
    const dist2 = haversineKm(r001, same);
    expect(dist2).toBeCloseTo(8.1155, 3);
    expect(estimateDeliveryEtaMinutes(10, r001, same)).toBe(35);

    // Case 3: Equator 0.1 deg north -> 11.1195 km -> round(27.799) + 5 = 33; prep 15 -> ETA 48
    const eq0 = { lat: 0, lng: 0 };
    const eq1 = { lat: 0.1, lng: 0 };
    expect(haversineKm(eq0, eq1)).toBeCloseTo(11.1195, 3);
    expect(estimateDeliveryEtaMinutes(15, eq0, eq1)).toBe(48);
  });

  it("is strictly deterministic for repeated calls with identical inputs", () => {
    const a = { lat: 19.11535, lng: 72.9464 };
    const b = { lat: 19.076, lng: 72.8777 };
    const first = estimateDeliveryEtaMinutes(18, a, b);
    const second = estimateDeliveryEtaMinutes(18, a, b);
    expect(first).toBe(second);
  });

  it("computes deterministic city centroid", () => {
    expect(
      computeCityCentroid([
        { lat: 12.9, lng: 77.5 },
        { lat: 13.0, lng: 77.6 },
        { lat: 13.1, lng: 77.7 },
      ]),
    ).toEqual({ lat: 13, lng: 77.6 });
  });
});
