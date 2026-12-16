import { MdArrowForward, MdVideocam } from 'react-icons/md';
import { Link } from 'react-router';
import { useCrag } from '../../context/CragContext';
import type { Route } from '../../types';
import { betaVideosPath } from '../../utils/routes/routePaths';
import './RouteTags.scss';

/** Scraped tag for routes with videos. The linked video chip stands in for it. */
const VIDEO_BETA_TAG = 'Video beta';

interface RouteTagsProps {
  sectorName: string;
  route: Pick<Route, 'name' | 'tags' | 'videos'>;
}

/** A route's tags, led by a chip that links to its beta videos when it has any. */
function RouteTags({ sectorName, route }: RouteTagsProps) {
  const { getUrl } = useCrag();
  const hasVideos = (route.videos?.length ?? 0) > 0;
  const allTags = route.tags ?? [];
  const tags = hasVideos ? allTags.filter((tag) => tag !== VIDEO_BETA_TAG) : allTags;
  if (!hasVideos && tags.length === 0) return null;
  return (
    <div className="route-tags">
      {hasVideos ? (
        // Stops the click here, so opening the videos does not highlight the route row.
        <span className="beta-video-link" onClick={(event) => event.stopPropagation()}>
          <Link className="link" to={getUrl(betaVideosPath(sectorName, route.name))} title="Watch beta videos">
            <span className="tag-chip tag-chip--video-beta">
              <MdVideocam className="beta-video-icon" aria-hidden="true" />
              {VIDEO_BETA_TAG}
              <span className="tag-chip__arrow" aria-hidden="true"><MdArrowForward /></span>
            </span>
          </Link>
        </span>
      ) : null}
      {tags.map((tag, index) => (
        <span key={index} className="tag-chip">{tag}</span>
      ))}
    </div>
  );
}

export default RouteTags;
