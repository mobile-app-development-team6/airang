import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { coordinates, STATION_ID_PATTERN } from './transit.types.js';
import type { TransitStation } from './transit.types.js';

type Entry = TransitStation & {
  aliases: string[];
  sourceLineCode: string;
  sourceStationCode: string;
};
function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
export function stationIdentity(
  lineCode: string,
  stationCode: string,
  line: string,
) {
  return (
    'krrail:' +
    createHash('sha256')
      .update(JSON.stringify([lineCode, stationCode, line]))
      .digest('hex')
      .slice(0, 24)
  );
}
export function validateStationCatalog(value: unknown): Entry[] {
  const snapshot = object(value);
  if (
    snapshot?.schemaVersion !== 1 ||
    !Array.isArray(snapshot.stations) ||
    !snapshot.stations.length
  )
    throw new Error('Invalid bundled station catalog');
  const ids = new Set<string>();
  return snapshot.stations.map((value) => {
    const row = object(value);
    if (
      !row ||
      !['id', 'name', 'line', 'sourceLineCode', 'sourceStationCode'].every(
        (key) =>
          typeof row[key] === 'string' &&
          (row[key] as string).trim().length > 0,
      ) ||
      !coordinates(row) ||
      !Array.isArray(row.aliases) ||
      !row.aliases.length ||
      !row.aliases.every(
        (name) => typeof name === 'string' && name.trim().length > 0,
      )
    )
      throw new Error('Invalid bundled station entry');
    const entry = row as Entry;
    if (
      !STATION_ID_PATTERN.test(entry.id) ||
      ids.has(entry.id) ||
      entry.id !==
        stationIdentity(
          entry.sourceLineCode,
          entry.sourceStationCode,
          entry.line,
        ) ||
      !entry.aliases.includes(entry.name)
    )
      throw new Error('Invalid or duplicated bundled station identity');
    ids.add(entry.id);
    return entry;
  });
}
const normalize = (value: string) =>
  value.normalize('NFC').toLowerCase().replace(/\s+/g, '').replace(/역$/, '');
function publicStation(entry: Entry): TransitStation {
  return {
    id: entry.id,
    name: entry.name,
    line: entry.line,
    longitude: entry.longitude,
    latitude: entry.latitude,
  };
}
@Injectable()
export class StationCatalog {
  private readonly rows = validateStationCatalog(
    JSON.parse(
      readFileSync(
        new URL(
          '../../data/transit/stations-kric-20260630.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
  private readonly byId = new Map(this.rows.map((entry) => [entry.id, entry]));
  search(query: string, limit: number) {
    const needle = normalize(query);
    return this.rows
      .map((entry) => {
        const names = entry.aliases.map(normalize);
        const rank = Math.min(
          ...names.map((name) =>
            name === needle
              ? 0
              : name.split('(')[0] === needle
                ? 1
                : name.startsWith(needle)
                  ? 2
                  : name.includes(needle)
                    ? 3
                    : 4,
          ),
        );
        return { entry, rank };
      })
      .filter((item) => item.rank < 4)
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          a.entry.name.localeCompare(b.entry.name, 'ko') ||
          a.entry.line.localeCompare(b.entry.line, 'ko') ||
          a.entry.id.localeCompare(b.entry.id),
      )
      .slice(0, limit)
      .map((item) => publicStation(item.entry));
  }
  station(id: string) {
    const entry = this.byId.get(id);
    return entry ? publicStation(entry) : null;
  }
}
