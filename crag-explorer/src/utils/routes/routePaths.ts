// Paths of sector and route pages inside a crag. Pass them to the crag's `getUrl`.

/** Pages look sectors and routes up by lowercased name. */
function nameSegment(name: string): string {
  return encodeURIComponent(name.toLowerCase());
}

export function sectorPath(sectorName: string): string {
  return `/sector/${nameSegment(sectorName)}`;
}

export function routePath(sectorName: string, routeName: string): string {
  return `${sectorPath(sectorName)}/${nameSegment(routeName)}`;
}

export function betaVideosPath(sectorName: string, routeName: string): string {
  return `/beta-videos/${nameSegment(sectorName)}/${nameSegment(routeName)}`;
}
