import { useState } from 'react';
import { imageAspectRatio } from '../../utils/media/imageAspectRatio';
import './GalleryPhoto.scss';

interface GalleryPhotoProps {
  /** URLs to try in order. When one fails to load, the next one is shown. */
  sources: readonly string[];
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  /** Width over height of whichever source loaded. */
  onLoad?: (aspectRatio: number) => void;
}

function unavailableText(): string {
  return navigator.onLine ? 'Photo could not be loaded' : 'Photo not available offline';
}

/**
 * A gallery photo that falls back through `sources`. Offline, only the cover's
 * thumbnail is saved, so the other photos end on a placeholder. Give it a `key`
 * per photo so a new photo starts again from the first source.
 */
function GalleryPhoto({ sources, alt, className, loading, onLoad }: GalleryPhotoProps) {
  const [failed, setFailed] = useState(0);
  const classes = ['gallery-photo', className].filter(Boolean).join(' ');

  if (failed >= sources.length) {
    const text = unavailableText();
    return (
      <div className={`${classes} gallery-photo--missing`} role="img" aria-label={`${alt}: ${text}`}>
        <span aria-hidden="true">{text}</span>
      </div>
    );
  }
  return (
    <img
      className={classes}
      src={sources[failed]}
      alt={alt}
      loading={loading}
      decoding="async"
      onLoad={(event) => {
        const ratio = imageAspectRatio(event.currentTarget);
        if (ratio !== null) onLoad?.(ratio);
      }}
      onError={() => setFailed((count) => count + 1)}
    />
  );
}

export default GalleryPhoto;
