import type { CragGuide } from '../guideData';
import type { GuideImages } from '../guideImages';
import { GUIDE_STYLES } from '../guideStyles';
import { GuideContents } from './GuideContents';
import { GuideCover } from './GuideCover';
import { SectorSection } from './SectorSection';
import { sectorAnchor } from './sectorAnchor';

interface GuideDocumentProps {
  guide: CragGuide;
  images: GuideImages;
}

/** The whole guide as one HTML page: cover, contents, then every sector. */
export function GuideDocument({ guide, images }: GuideDocumentProps) {
  const routeCount = guide.sectors.reduce((total, sector) => total + sector.routes.length, 0);
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <title>{`${guide.name} guide`}</title>
        <style dangerouslySetInnerHTML={{ __html: GUIDE_STYLES }} />
      </head>
      <body>
        <GuideCover
          name={guide.name}
          sectorCount={guide.sectors.length}
          routeCount={routeCount}
          coverSrc={images.cover}
        />
        <GuideContents sectorNames={guide.sectors.map((sector) => sector.name)} />
        {guide.sectors.map((sector, index) => (
          <SectorSection key={index} anchor={sectorAnchor(index)} sector={sector} topoSrc={images.topos} />
        ))}
      </body>
    </html>
  );
}
