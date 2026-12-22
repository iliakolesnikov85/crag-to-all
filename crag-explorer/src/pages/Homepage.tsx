import React, { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { MdCloudOff } from 'react-icons/md';
import {
  buildHomepageSeo,
  cragPagePath,
  HOMEPAGE_HEADING,
} from '@crag-to-all/shared-crag';
import { Crag } from '../types';
import './Homepage.scss';
import { useIsMobileLayout } from '../utils/browser/useIsMobileLayout';
import { usePageHead } from '../utils/browser/usePageHead';
import { siteOrigin } from '../utils/browser/siteUrl';
import { useOfflineCrags } from '../utils/offline/useOfflineCrags';
import { useOnlineStatus } from '../utils/browser/useOnlineStatus';
import OfflineStatusBadge, {
  OfflineBadgeState,
} from '../components/offline/OfflineStatusBadge';
import UnpublishedBadge from '../components/layout/UnpublishedBadge';
import { groupCragsByCountry } from '../utils/groupCragsByCountry';
import { getCragGalleryThumbUrl } from '../utils/storage/firebaseStorage';

const assetUrl = (path: string) => `${import.meta.env.BASE_URL}${path}`.replace(/\/{2,}/g, '/');

interface HomepageProps {
  crags: Crag[];
}

type CardImageCrag = Pick<Crag, 'id' | 'titleImage'>;

function resolveBadgeState(
  isDownloaded: boolean,
  needsUpdate: boolean,
): OfflineBadgeState {
  if (!isDownloaded) return 'not-saved';
  if (needsUpdate) return 'update';
  return 'saved';
}

/**
 * Card images to try in order: the gallery cover's thumbnail, then the app
 * icon. Offline, the cover loads only for a crag whose pack is saved.
 */
function cardImageSources(crag: CardImageCrag): string[] {
  return [
    ...(crag.titleImage ? [getCragGalleryThumbUrl(crag.id, crag.titleImage)] : []),
    assetUrl('icon.svg'),
  ];
}

/** Give it a `key` per crag and cover, so a new cover starts from its first source. */
function CragCardImage({ crag }: { crag: CardImageCrag }) {
  const sources = cardImageSources(crag);
  const last = sources.length - 1;
  const [failed, setFailed] = useState(0);
  return (
    <img
      className="crag-card__bg"
      src={sources[Math.min(failed, last)]}
      alt=""
      decoding="async"
      onError={() => setFailed((count) => Math.min(count + 1, last))}
    />
  );
}

const Homepage: React.FC<HomepageProps> = ({ crags }) => {
  const isMobile = useIsMobileLayout();
  const online = useOnlineStatus();
  const listedIds = useMemo(() => new Set(crags.map((crag) => crag.id)), [crags]);
  const { downloadedIds, updateStatusMap } = useOfflineCrags(listedIds);
  const groups = useMemo(
    () => groupCragsByCountry(crags, window.location.hostname),
    [crags],
  );
  usePageHead(() => buildHomepageSeo(crags, siteOrigin()), [crags]);

  return (
    <div className="page crag-selector">
      <div className="crag-selector-header">
        <h1 className="crag-selector-header__title">{HOMEPAGE_HEADING}</h1>
      </div>

      {groups.map((group) => (
        <section key={group.key} className="crag-country" aria-labelledby={`country-${group.key}`}>
          <h2 id={`country-${group.key}`} className="crag-country__title">
            <span>{group.name}</span>
            {group.flagUrl && (
              <img
                className="crag-country__flag"
                src={group.flagUrl}
                alt=""
                width={36}
                height={24}
                decoding="async"
              />
            )}
          </h2>
          <div className="crags-grid">
            {group.crags.map((crag) => {
              const isDownloaded = downloadedIds.has(crag.id);
              const disabled = !online && !isDownloaded;
              const badgeState = resolveBadgeState(
                isDownloaded,
                updateStatusMap.get(crag.id) ?? false,
              );
              const showBadge = isMobile && (online || isDownloaded);
              const blurb = crag.description?.trim() || '';
              const overviewPath = cragPagePath(crag.id);
              const downloadPath = `${overviewPath}/download`;
              const badgeTo =
                badgeState === 'update' || badgeState === 'not-saved'
                  ? downloadPath
                  : undefined;

              const cardContent = (
                <>
                  <div className="crag-card__media">
                    <CragCardImage key={`${crag.id}:${crag.titleImage ?? ''}`} crag={crag} />
                    <div className="crag-card__overlay" aria-hidden="true" />
                    <h3 className="crag-name">{crag.cragName}</h3>
                  </div>
                  {blurb && (
                    <div className="crag-card__body">
                      <p className="crag-card__blurb">{blurb}</p>
                    </div>
                  )}
                </>
              );

              return (
                <div
                  key={crag.id}
                  className={`crag-card${disabled ? ' crag-card--disabled' : ''}`}
                >
                  {crag.published === false && <UnpublishedBadge variant="card" />}
                  {showBadge && (
                    <OfflineStatusBadge
                      state={badgeState}
                      variant="card"
                      to={badgeTo}
                    />
                  )}
                  {disabled ? (
                    <div className="crag-card__link" aria-disabled="true">
                      {cardContent}
                    </div>
                  ) : (
                    <Link to={overviewPath} className="crag-card__link">
                      {cardContent}
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {!online && (
        <p className="crag-selector-offline-hint crag-selector-offline-hint--warn" role="note">
          <span className="crag-selector-offline-hint__title">
            <span className="crag-selector-offline-hint__icon" aria-hidden="true">
              <MdCloudOff focusable="false" />
            </span>
            You are offline
          </span>
          Dimmed crags are not saved on this device — open them after you reconnect.
        </p>
      )}
      {isMobile && online && (
        <p className="crag-selector-offline-hint" role="note">
          Crags can be downloaded for offline use — open a crag and use the Download tab.
        </p>
      )}
    </div>
  );
};

export default Homepage;
