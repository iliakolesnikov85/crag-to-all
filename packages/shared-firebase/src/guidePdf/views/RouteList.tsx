import type { GuideRoute } from '../guideData';

const STAR_COUNT = 3;

interface RouteListProps {
  routes: readonly GuideRoute[];
  /** Print 1., 2., … before each name, to match the numbers on a topo. */
  numbered: boolean;
}

/** Rating rounded to whole stars, as text, so no star font or CSS is needed. */
function ratingStars(rating: number): string {
  const full = Math.min(STAR_COUNT, Math.max(0, Math.round(rating)));
  return '★'.repeat(full) + '☆'.repeat(STAR_COUNT - full);
}

export function RouteList({ routes, numbered }: RouteListProps) {
  return (
    <ul className="guide-routes">
      {routes.map((route, index) => (
        <li key={index} className="guide-route">
          <div className="guide-route__title">
            {numbered ? <span className="guide-route__number">{index + 1}.</span> : null}
            <span className="guide-route__name">{route.name}</span>
            {route.grade ? <span className="guide-route__grade">{route.grade}</span> : null}
            {route.rating ? <span className="guide-route__rating">{ratingStars(route.rating)}</span> : null}
            {typeof route.height === 'number' ? <span className="guide-route__height">{route.height} m</span> : null}
          </div>
          {route.description ? <p className="guide-route__desc">{route.description}</p> : null}
          {route.tags.length > 0 ? (
            <div className="guide-route__tags">
              {route.tags.map((tag, tagIndex) => (
                <span key={tagIndex} className="guide-tag">
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
