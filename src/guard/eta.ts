import type { Coordinates } from "../shared/index.js";

const EARTH_RADIUS_KM = 6371;
const MINUTES_PER_KM = 2.5; // 24 km/h average urban delivery speed
const HANDOFF_BUFFER_MINUTES = 5;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineKm(from: Coordinates, to: Coordinates): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function estimateDeliveryEtaMinutes(
  prepMinutes: number,
  restaurantCoords: Coordinates,
  userCoords: Coordinates,
): number {
  const distanceKm = haversineKm(restaurantCoords, userCoords);
  const travelMinutes = Math.round(distanceKm * MINUTES_PER_KM) + HANDOFF_BUFFER_MINUTES;
  return Math.max(1, Math.round(prepMinutes) + travelMinutes);
}

export function computeCityCentroid(points: readonly Coordinates[]): Coordinates {
  if (points.length === 0) {
    throw new Error("Cannot compute centroid of empty coordinates list.");
  }
  const sum = points.reduce(
    (acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }),
    { lat: 0, lng: 0 },
  );
  return {
    lat: Number((sum.lat / points.length).toFixed(5)),
    lng: Number((sum.lng / points.length).toFixed(5)),
  };
}
