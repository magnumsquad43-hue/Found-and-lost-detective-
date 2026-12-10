export interface CampusZone {
  name: string;
  lat: number;
  lng: number;
  deskName: string;
}

export const CAMPUS_ZONES: CampusZone[] = [
  {
    name: "Main Library Desk",
    deskName: "Main Library Desk",
    lat: 37.4275,
    lng: -122.1697,
  },
  {
    name: "Student Union Security",
    deskName: "Student Union Security",
    lat: 37.4241,
    lng: -122.1705,
  },
  {
    name: "Science Block Reception",
    deskName: "Science Block Reception",
    lat: 37.4289,
    lng: -122.1742,
  },
  {
    name: "North Gate Guardhouse",
    deskName: "North Gate Guardhouse",
    lat: 37.4328,
    lng: -122.1674,
  },
];

export const ITEM_CATEGORIES = [
  "Backpack / Bag",
  "Electronics / Laptop",
  "Phone / Tablet",
  "Keys / Access Card",
  "Water Bottle / Flask",
  "Wallet / ID",
  "Headphones / Earbuds",
  "Other",
] as const;

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export interface DeterministicScoreBreakdown {
  visualScore: number;
  geoScore: number;
  timeScore: number;
  visualContribution: number;
  geoContribution: number;
  timeContribution: number;
  haversineMeters: number;
  hoursElapsed: number;
  totalScore: number;
}

export function calculateGeoScore(distanceMeters: number): number {
  if (distanceMeters <= 100) return 100;
  if (distanceMeters >= 2000) return 0;
  return 100 * (1 - (distanceMeters - 100) / 1900);
}

export function calculateTimeScore(hoursElapsed: number): number {
  return 100 * Math.exp(-Math.max(0, hoursElapsed) / 72);
}

export function calculateDeterministicScoreBreakdown(
  visualScore: number,
  distanceMeters: number,
  hoursElapsed: number
): DeterministicScoreBreakdown {
  const clampedVisual = Math.min(100, Math.max(0, visualScore));
  const geoScore = calculateGeoScore(distanceMeters);
  const timeScore = calculateTimeScore(hoursElapsed);

  const visualContribution = clampedVisual * 0.5;
  const geoContribution = geoScore * 0.3;
  const timeContribution = timeScore * 0.2;
  const totalScore = Number(
    (visualContribution + geoContribution + timeContribution).toFixed(2)
  );

  return {
    visualScore: Number(clampedVisual.toFixed(2)),
    geoScore: Number(geoScore.toFixed(2)),
    timeScore: Number(timeScore.toFixed(2)),
    visualContribution: Number(visualContribution.toFixed(2)),
    geoContribution: Number(geoContribution.toFixed(2)),
    timeContribution: Number(timeContribution.toFixed(2)),
    haversineMeters: Number(distanceMeters.toFixed(1)),
    hoursElapsed: Number(hoursElapsed.toFixed(2)),
    totalScore,
  };
}

export function calculateDeterministicScore(
  visualScore: number,
  distanceMeters: number,
  hoursElapsed: number
): number {
  return calculateDeterministicScoreBreakdown(
    visualScore,
    distanceMeters,
    hoursElapsed
  ).totalScore;
}

export function selectNearestSafeZone(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): { zone: CampusZone; midpoint: { lat: number; lng: number }; distanceMeters: number } {
  const midpoint = {
    lat: (lat1 + lat2) / 2,
    lng: (lng1 + lng2) / 2,
  };

  let bestZone = CAMPUS_ZONES[0];
  let bestDistance = haversineMeters(
    midpoint.lat,
    midpoint.lng,
    bestZone.lat,
    bestZone.lng
  );

  for (const zone of CAMPUS_ZONES.slice(1)) {
    const dist = haversineMeters(midpoint.lat, midpoint.lng, zone.lat, zone.lng);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestZone = zone;
    }
  }

  return {
    zone: bestZone,
    midpoint,
    distanceMeters: Number(bestDistance.toFixed(1)),
  };
}
