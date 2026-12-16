import { routesOnTopo } from '@crag-to-all/shared-crag';
import type { GuideSector } from '../guideData';
import { RouteList } from './RouteList';
import { TopoFigure } from './TopoFigure';

/** Text sector fields, in print order, with their labels. */
const TEXT_PROPERTIES = [
  ['season', 'Season'],
  ['approachTime', 'Approach'],
  ['altitude', 'Altitude'],
  ['orientation', 'Orientation'],
  ['timeInSun', 'Sun'],
] as const satisfies readonly (readonly [keyof GuideSector, string])[];

interface SectorSectionProps {
  /** Element id the contents links to. */
  anchor: string;
  sector: GuideSector;
  /** Data URL of each topo, keyed by `imageFile`. */
  topoSrc: ReadonlyMap<string, string>;
}

interface SectorProperty {
  label: string;
  value: string;
}

function sectorProperties(sector: GuideSector): SectorProperty[] {
  const properties: SectorProperty[] = [];
  if (sector.geo) {
    properties.push({ label: 'Coordinates', value: `${sector.geo.lat}, ${sector.geo.lon}` });
  }
  for (const [key, label] of TEXT_PROPERTIES) {
    const value = sector[key];
    if (value) properties.push({ label, value });
  }
  return properties;
}

/** One sector: its details, a page per topo with that topo's routes, then routes on no topo. */
export function SectorSection({ anchor, sector, topoSrc }: SectorSectionProps) {
  const properties = sectorProperties(sector);
  const unplaced = sector.routes.filter(
    (route) => !route.images.some((image) => sector.topos.includes(image.imageFile)),
  );
  return (
    <section className="guide-sector" id={anchor}>
      <h2>{sector.name}</h2>
      {properties.length > 0 ? (
        <dl className="guide-sector__properties">
          {properties.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {sector.topos.map((imageFile, index) => {
        const topoRoutes = routesOnTopo(sector.routes, imageFile);
        return (
          // A sector can list the same topo file twice, so the file alone is not a unique key.
          <div key={`${index}:${imageFile}`} className="guide-topo">
            <p className="guide-topo__caption">
              Topo {index + 1} of {sector.topos.length}
            </p>
            <div className="guide-topo__frame">
              <TopoFigure
                src={topoSrc.get(imageFile) ?? ''}
                alt={`${sector.name}, topo ${index + 1}`}
                lines={topoRoutes.map(({ line }) => line)}
              />
            </div>
            {topoRoutes.length > 0 ? (
              <RouteList routes={topoRoutes.map(({ route }) => route)} numbered />
            ) : (
              <p className="guide-empty">No routes on this topo yet.</p>
            )}
          </div>
        );
      })}
      {unplaced.length > 0 ? (
        <div className="guide-unplaced">
          <h3>Routes without a topo</h3>
          <RouteList routes={unplaced} numbered={false} />
        </div>
      ) : null}
      {sector.topos.length === 0 && sector.routes.length === 0 ? (
        <p className="guide-empty">No routes yet.</p>
      ) : null}
    </section>
  );
}
