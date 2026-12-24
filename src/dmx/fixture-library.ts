// Searchable fixture library data. The JSON file is generated from QLC+ fixture
// definitions by scripts/build-fixture-library.py (Apache-2.0, see
// THIRD_PARTY_NOTICES.md). Each mode keeps the exact channel order of the lamp.

import rawLibrary from "./fixture-library.json" with { type: "json" };
import type { ChannelRole } from "./model.ts";

export interface LibraryMode {
  name: string;
  channels: ChannelRole[];
}

export interface LibraryFixture {
  id: string;
  manufacturer: string;
  model: string;
  type: string;
  modes: LibraryMode[];
}

interface RawLibrary {
  source: string;
  license: string;
  version: number;
  fixtureCount: number;
  modeCount: number;
  manufacturers: string[];
  fixtures: LibraryFixture[];
}

const data = rawLibrary as unknown as RawLibrary;

export const FIXTURE_LIBRARY_SOURCE = data.source;
export const FIXTURE_LIBRARY_LICENSE = data.license;
export const FIXTURE_LIBRARY: LibraryFixture[] = data.fixtures;
export const FIXTURE_LIBRARY_MANUFACTURERS: string[] = data.manufacturers;
export const FIXTURE_LIBRARY_MODE_COUNT = data.modeCount;
export const FIXTURE_LIBRARY_FIXTURE_COUNT = data.fixtureCount;

const fixtureMap = new Map(FIXTURE_LIBRARY.map((fixture) => [fixture.id, fixture]));

export function findLibraryFixture(id: string): LibraryFixture | null {
  return fixtureMap.get(id) ?? null;
}

/** Deterministic profile id for an imported library mode. */
export function libraryProfileId(fixtureId: string, modeIndex: number): string {
  return `lib_${fixtureId}_m${modeIndex}`;
}

/** Catalog payload for the browser. It carries everything needed to search and add lamps. */
export function fixtureLibraryCatalog(): {
  source: string;
  license: string;
  fixtureCount: number;
  modeCount: number;
  manufacturers: string[];
  fixtures: LibraryFixture[];
} {
  return {
    source: FIXTURE_LIBRARY_SOURCE,
    license: FIXTURE_LIBRARY_LICENSE,
    fixtureCount: FIXTURE_LIBRARY_FIXTURE_COUNT,
    modeCount: FIXTURE_LIBRARY_MODE_COUNT,
    manufacturers: FIXTURE_LIBRARY_MANUFACTURERS,
    fixtures: FIXTURE_LIBRARY,
  };
}
