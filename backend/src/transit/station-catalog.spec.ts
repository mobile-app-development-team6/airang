import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  StationCatalog,
  stationIdentity,
  validateStationCatalog,
} from './station-catalog.js';

const snapshot = () =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../data/transit/stations-kric-20260630.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );

describe('Official bundled station catalog', () => {
  it('validates every bundled identity and coordinate, preserving all distinct line/station entries', () => {
    const entries = validateStationCatalog(snapshot());
    expect(entries).toHaveLength(1097);
    expect(new Set(entries.map((row) => row.id)).size).toBe(entries.length);
  });
  it('finds the Dongjak interchange by line and normalizes whitespace and the station suffix', () => {
    const catalog = new StationCatalog();
    const results = catalog.search('동작', 20);
    expect(results).toHaveLength(2);
    expect(results.some((row) => row.line.includes('4호선'))).toBe(true);
    expect(results.some((row) => row.line.includes('9호선'))).toBe(true);
    expect(new Set(results.map((row) => row.id)).size).toBe(2);
    expect(catalog.search(' 동 작 역 ', 20)).toEqual(results);
    expect(catalog.search('노량진역', 20)).toHaveLength(2);
  });
  it('keeps Isu aliases searchable without merging separate lines or unrelated same-name stations', () => {
    const catalog = new StationCatalog();
    const isu = catalog.search('이수', 20);
    const seven = isu.filter((row) => row.line.includes('7호선'));
    expect(seven).toHaveLength(1);
    expect(catalog.search('총신대입구', 20).map((row) => row.id)).toContain(
      seven[0]!.id,
    );
    const gwangundae = catalog.search('광운대', 20);
    expect(gwangundae.some((row) => row.line === '경춘선')).toBe(true);
    expect(gwangundae.some((row) => row.line === '경의중앙선')).toBe(true);
  });
  it('restores a saved ID from a fresh instance without prior searches and returns only public fields', () => {
    const [station] = new StationCatalog().search('흑석역', 20);
    expect(station).toEqual({
      id: 'krrail:20c8c8884578bb97a67509a6',
      name: '흑석(중앙대입구)',
      line: '서울 도시철도 9호선',
      longitude: 126.963611,
      latitude: 37.508889,
    });
    expect(new StationCatalog().station(station!.id)).toEqual(station);
    station!.name = 'client mutation';
    expect(new StationCatalog().station(station!.id)!.name).toBe(
      '흑석(중앙대입구)',
    );
    expect(new StationCatalog().station('krrail:' + '0'.repeat(24))).toBeNull();
  });
  it('supports national coverage, bounded results, exact matches first and empty searches', () => {
    const catalog = new StationCatalog();
    expect(catalog.search('부산역', 20)[0]!.name.replace(/역$/, '')).toBe(
      '부산',
    );
    expect(catalog.search('중앙', 1)).toHaveLength(1);
    expect(catalog.search('서울', 50).length).toBeLessThanOrEqual(50);
    expect(catalog.search('없는역이름xyz', 20)).toEqual([]);
    expect(catalog.search('흑석', 20)).toEqual(catalog.search('흑석', 20));
  });
  it('rejects corrupt bundle coordinates, inconsistent identities and duplicates at startup', () => {
    for (const mutate of [
      (s: ReturnType<typeof snapshot>) => {
        s.stations[0].latitude = null;
      },
      (s: ReturnType<typeof snapshot>) => {
        s.stations[0].longitude = 181;
      },
      (s: ReturnType<typeof snapshot>) => {
        s.stations[0].sourceStationCode = 'changed';
      },
      (s: ReturnType<typeof snapshot>) => {
        s.stations.push(s.stations[0]);
      },
      (s: ReturnType<typeof snapshot>) => {
        s.stations[0].aliases = [];
      },
    ]) {
      const value = snapshot();
      mutate(value);
      expect(() => validateStationCatalog(value)).toThrow();
    }
    expect(() =>
      validateStationCatalog({ schemaVersion: 1, stations: [] }),
    ).toThrow();
  });
  it('derives IDs from source station and line identity rather than source ordering, name or coordinates', () => {
    const row = snapshot().stations.find(
      (row: { name: string }) => row.name === '흑석(중앙대입구)',
    );
    const changed = {
      ...row,
      name: '역명 변경',
      aliases: ['역명 변경'],
      latitude: row.latitude + 0.0001,
    };
    expect(
      validateStationCatalog({ schemaVersion: 1, stations: [changed] })[0]!.id,
    ).toBe(row.id);
    expect(
      stationIdentity(row.sourceLineCode, row.sourceStationCode, '다른 노선'),
    ).not.toBe(row.id);
  });
});
