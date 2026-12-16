import { sectorAnchor } from './sectorAnchor';

interface GuideContentsProps {
  sectorNames: readonly string[];
}

/** Second page: every sector, linked to its section. */
export function GuideContents({ sectorNames }: GuideContentsProps) {
  return (
    <nav className="guide-contents">
      <h2>Contents</h2>
      {sectorNames.length > 0 ? (
        <ol className="guide-contents__list">
          {sectorNames.map((name, index) => (
            <li key={index}>
              <a href={`#${sectorAnchor(index)}`}>{name}</a>
            </li>
          ))}
        </ol>
      ) : (
        <p className="guide-empty">No sectors yet.</p>
      )}
    </nav>
  );
}
