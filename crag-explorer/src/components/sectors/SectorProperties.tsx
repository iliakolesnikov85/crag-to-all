import type { ReactNode } from 'react';
import type { IconType } from 'react-icons';
import {
  MdCalendarMonth,
  MdDirectionsWalk,
  MdExplore,
  MdLocationOn,
  MdTerrain,
  MdWbSunny,
} from 'react-icons/md';
import { Link } from 'react-router';
import { useCrag } from '../../context/CragContext';
import type { Sector } from '../../types';
import { focusSectorOnMap } from '../../utils/map';
import './SectorProperties.scss';

/** Text sector fields, in display order. */
const TEXT_PROPERTIES = [
  { key: 'season', title: 'Best season', Icon: MdCalendarMonth },
  { key: 'approachTime', title: 'Approach time', Icon: MdDirectionsWalk },
  { key: 'altitude', title: 'Altitude', Icon: MdTerrain },
  { key: 'orientation', title: 'Orientation', Icon: MdExplore },
  { key: 'timeInSun', title: 'Time in sun', Icon: MdWbSunny },
] as const satisfies readonly { key: keyof Sector; title: string; Icon: IconType }[];

type TextPropertyKey = (typeof TEXT_PROPERTIES)[number]['key'];

interface SectorPropertiesProps {
  sector: Pick<Sector, 'geo' | TextPropertyKey>;
}

interface SectorPropertyProps {
  title: string;
  Icon: IconType;
  children: ReactNode;
}

function SectorProperty({ title, Icon, children }: SectorPropertyProps) {
  return (
    <div className="sector-property" title={title}>
      <span className="icon"><Icon aria-hidden="true" /></span>
      <span className="value">{children}</span>
    </div>
  );
}

/** A sector's coordinates, linked to the map, and its text details. */
function SectorProperties({ sector }: SectorPropertiesProps) {
  const { crag, getUrl } = useCrag();
  const { geo } = sector;
  return (
    <div className="sector-properties">
      {geo ? (
        <SectorProperty title="Coordinates" Icon={MdLocationOn}>
          <Link className="link" to={getUrl('/map')} onClick={() => focusSectorOnMap(crag.id, geo)}>
            {`${geo.lat}, ${geo.lon}`}
          </Link>
        </SectorProperty>
      ) : null}
      {TEXT_PROPERTIES.map(({ key, title, Icon }) => (
        sector[key] ? (
          <SectorProperty key={key} title={title} Icon={Icon}>{sector[key]}</SectorProperty>
        ) : null
      ))}
    </div>
  );
}

export default SectorProperties;
