interface GuideCoverProps {
  name: string;
  sectorCount: number;
  routeCount: number;
  /** Data URL of the cover photo. */
  coverSrc: string;
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** First page: the cover photo, the crag name and its size. */
export function GuideCover({ name, sectorCount, routeCount, coverSrc }: GuideCoverProps) {
  return (
    <section className="guide-cover">
      <img className="guide-cover__photo" src={coverSrc} alt="" />
      <div className="guide-cover__title">
        <h1>{name}</h1>
        <p className="guide-cover__badge">Guidebook</p>
        <p className="guide-cover__counts">
          {countLabel(sectorCount, 'sector')} · {countLabel(routeCount, 'route')}
        </p>
      </div>
    </section>
  );
}
