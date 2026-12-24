import data from "./fixture-library.json";

export interface LibraryFixtureMode {
  name: string;
  channels: string[];
}

export interface LibraryFixture {
  id: string;
  manufacturer: string;
  model: string;
  type: string;
  modes: LibraryFixtureMode[];
}

export const FIXTURE_LIBRARY_SOURCE: string = data.source;
export const FIXTURE_LIBRARY_LICENSE: string = data.license;
export const FIXTURE_LIBRARY: LibraryFixture[] = data.fixtures;
export const FIXTURE_LIBRARY_MANUFACTURERS: string[] = data.manufacturers;
export const FIXTURE_LIBRARY_MODE_COUNT: number = data.modeCount;
export const FIXTURE_LIBRARY_FIXTURE_COUNT: number = data.fixtureCount;
const fixtureMap = new Map(FIXTURE_LIBRARY.map((fixture) => [fixture.id, fixture]));

export function findLibraryFixture(id: string): LibraryFixture | null {
  return fixtureMap.get(id) ?? null;
}

export function libraryProfileId(fixtureId: string, modeIndex: number): string {
  return `lib_${fixtureId}_m${modeIndex}`;
}

export function fixtureLibraryCatalog() {
  return {
    source: FIXTURE_LIBRARY_SOURCE,
    license: FIXTURE_LIBRARY_LICENSE,
    fixtureCount: FIXTURE_LIBRARY_FIXTURE_COUNT,
    modeCount: FIXTURE_LIBRARY_MODE_COUNT,
    manufacturers: FIXTURE_LIBRARY_MANUFACTURERS,
    fixtures: FIXTURE_LIBRARY,
  };
}
