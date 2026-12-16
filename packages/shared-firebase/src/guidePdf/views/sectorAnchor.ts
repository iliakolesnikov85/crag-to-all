/** Element id of a sector's section, so the contents can link to it. */
export function sectorAnchor(index: number): string {
  return `sector-${index + 1}`;
}
