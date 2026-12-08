/** Search parameter that opens the Map tab with sector placement on. */
export const ADD_SECTOR_PARAM = 'add';
export const ADD_SECTOR_VALUE = 'sector';

/** The Map tab path that starts placing a new sector. `getUrl` builds the crag's paths. */
export function mapAddSectorPath(getUrl: (url: string) => string): string {
  return getUrl(`map?${ADD_SECTOR_PARAM}=${ADD_SECTOR_VALUE}`);
}

/** True when the URL asks the Map tab to start placing a new sector. */
export function wantsSectorPlacement(params: URLSearchParams): boolean {
  return params.get(ADD_SECTOR_PARAM) === ADD_SECTOR_VALUE;
}
