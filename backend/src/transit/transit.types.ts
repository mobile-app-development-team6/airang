export type Coordinates = { longitude: number; latitude: number };
export type TransitStation = Coordinates & {
  id: string;
  name: string;
  line: string;
};
export type TransitMode = 'transit' | 'car' | 'walk';
export type TravelOrigin = Coordinates & {
  id: string;
  name: string;
  address: string;
};
export interface TransitProvider {
  origins(query: string, limit: number): Promise<TravelOrigin[]>;
  ensureRouting(mode?: TransitMode): void;
  search(query: string, limit: number): Promise<TransitStation[]>;
  station(id: string): Promise<TransitStation | null>;
  shortestSeconds(
    origin: Coordinates,
    destination: Coordinates,
    signal: AbortSignal,
    mode?: TransitMode,
  ): Promise<number | null>;
}
export const TRANSIT_PROVIDER = Symbol('TRANSIT_PROVIDER');
export const STATION_ID_PATTERN = /^krrail:[0-9a-f]{24}$/;
export type TransitQuery = {
  originLatitude?: number;
  originLongitude?: number;
  travelMode?: TransitMode;
  originStationId?: string;
  maxTravelMinutes?: number;
};
export function coordinates(value: unknown): Coordinates | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as Record<string, unknown>;
  if (p.coordinateSystem !== undefined && p.coordinateSystem !== 'WGS84')
    return null;
  if (
    typeof p.longitude !== 'number' ||
    typeof p.latitude !== 'number' ||
    !Number.isFinite(p.longitude) ||
    !Number.isFinite(p.latitude) ||
    p.longitude < -180 ||
    p.longitude > 180 ||
    p.latitude < -90 ||
    p.latitude > 90
  )
    return null;
  return { longitude: p.longitude, latitude: p.latitude };
}
