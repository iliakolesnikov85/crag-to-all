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
 * A photo that falls back through `sources`, such as a thumbnail and then the
 * full-size file, and ends on a placeholder. Gallery photos and topo previews
 * use it. Offline, a gallery shows only the cover's thumbnail, and a topo
 * preview shows the saved thumbnail, or the saved full-size topo when the
 * thumbnail was not saved. Give it a `key` per photo so a new photo starts
 * again from the first source.
 */
function GalleryPhoto({ sources, alt, className, loading, onLoad }: GalleryPhotoProps) {
  const [failed, setFailed] = useState(0);
  const classes = ['gallery-photo', className].filter(Boolean).join(' ');

  if (failed >= sources.length) {
    const text = unavailableText();
    return (
      <div className={`${classes} gallery-photo--missing`} role="img" aria-label={alt ? `${alt}: ${text}` : text}>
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
