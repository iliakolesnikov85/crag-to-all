import { getCragImageUrl, getCragTopoThumbUrl } from '../../utils/storage/firebaseStorage';
import GalleryPhoto from '../gallery/GalleryPhoto';
import './TopoThumb.scss';

interface TopoThumbProps {
  cragId: string;
  /** Without one, an empty square keeps the rows lined up. */
  imageFile?: string;
}

/**
 * A topo as a small square: its thumbnail, else the full topo, else an empty
 * square. The table around it sets `--topo-thumb-size`.
 */
function TopoThumb({ cragId, imageFile }: TopoThumbProps) {
  if (!imageFile) {
    return <span className="topo-thumb" aria-hidden="true" />;
  }
  return (
    <GalleryPhoto
      key={`${cragId}/${imageFile}`}
      className="topo-thumb"
      sources={[
        getCragTopoThumbUrl(cragId, imageFile),
        getCragImageUrl(cragId, imageFile),
      ]}
      alt=""
      loading="lazy"
    />
  );
}

export default TopoThumb;
