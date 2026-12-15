import { MAX_CRAG_IMAGES } from '@crag-to-all/shared-crag';
import React, { useCallback, useRef, useState } from 'react';
import { MdAddPhotoAlternate } from 'react-icons/md';
import { uploadCragGalleryImage } from '../../api/client';
import { canManageCrag } from '../../api/permissions';
import { usePatchCrag } from '../../api/useCragMutations';
import { useCanManageCrag } from '../../auth/useAuthSession';
import Button from '../../components/ui/Button';
import GalleryPhotoMenu from '../../components/gallery/GalleryPhotoMenu';
import GalleryPhoto from '../../components/gallery/GalleryPhoto';
import PhotoViewerModal from '../../components/gallery/PhotoViewerModal';
import { confirm } from '../../context/ConfirmContext';
import { useCrag } from '../../context/CragContext';
import type { CragImage } from '../../types';
import { getCragGalleryThumbUrl } from '../../utils/storage/firebaseStorage';
import { appendGalleryImages, toggleTitleImage } from '../../utils/media/galleryImages';
import { TOPO_ACCEPT, validateTopoFile } from '../../utils/media/topoImage';
import { moveTopoImage, removeTopoImage } from '../../utils/media/topoImages';
import './PhotosPage.scss';

const MISSING_VERSION_MESSAGE = 'This crag cannot be saved because it has no version.';
const PERMISSION_MESSAGE = 'You do not have permission to edit this crag.';

interface PhotosPageProps {
  images: CragImage[];
  version?: number;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function roomMessage(room: number): string {
  if (room <= 0) return `The gallery is full (${MAX_CRAG_IMAGES} photos).`;
  return `Only ${room} more ${room === 1 ? 'photo fits' : 'photos fit'} in the gallery.`;
}

const PhotosPage: React.FC<PhotosPageProps> = ({ images, version }) => {
  const { crag } = useCrag();
  const canEdit = useCanManageCrag(crag.id);
  const patchCrag = usePatchCrag(crag.id);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);

  const busy = status !== null || patchCrag.isPending;
  const count = images.length;
  const photoLabel = useCallback(
    (index: number) => `${crag.cragName}, photo ${index + 1} of ${count}`,
    [crag.cragName, count],
  );

  /** Checks the caller may save, and returns the version to save on. */
  const saveVersion = (): number | null => {
    if (!canManageCrag(crag.id)) {
      setProblems([PERMISSION_MESSAGE]);
      return null;
    }
    if (version == null) {
      setProblems([MISSING_VERSION_MESSAGE]);
      return null;
    }
    return version;
  };

  const saveImages = async (next: CragImage[] | null, failure: string) => {
    if (next == null || busy) return;
    const baseVersion = saveVersion();
    if (baseVersion == null) return;
    setProblems([]);
    try {
      await patchCrag.mutateAsync({ base: { images, version: baseVersion }, patch: { images: next } });
    } catch (error) {
      console.error(`${failure}:`, error);
      setProblems([errorMessage(error, failure)]);
    }
  };

  const handleDelete = async (index: number) => {
    const image = images[index];
    if (!image || busy) return;
    const confirmed = await confirm({
      title: 'Delete photo',
      message:
        image.type === 'title'
          ? 'Delete this photo from the gallery? It is the crag\'s cover, so the crag will have none.'
          : 'Delete this photo from the gallery?',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    await saveImages(removeTopoImage(images, index), 'Failed to delete photo');
  };

  const handleFiles = async (picked: File[]) => {
    if (picked.length === 0 || busy) return;
    const baseVersion = saveVersion();
    if (baseVersion == null) return;

    const found: string[] = [];
    const room = MAX_CRAG_IMAGES - images.length;
    if (picked.length > room) found.push(roomMessage(room));
    setProblems([]);
    setStatus('Checking photos…');
    try {
      const valid: File[] = [];
      for (const file of picked.slice(0, Math.max(room, 0))) {
        const result = await validateTopoFile(file);
        if (result.ok) valid.push(file);
        else found.push(`${file.name}: ${result.error}`);
      }

      const uploaded: string[] = [];
      for (const [index, file] of valid.entries()) {
        setStatus(`Uploading ${index + 1} of ${valid.length}…`);
        try {
          uploaded.push((await uploadCragGalleryImage(crag.id, file)).imageFile);
        } catch (error) {
          console.error(`Failed to upload ${file.name}:`, error);
          found.push(`${file.name}: ${errorMessage(error, 'Failed to upload photo')}`);
        }
      }

      if (uploaded.length > 0) {
        setStatus('Saving…');
        await patchCrag.mutateAsync({
          base: { images, version: baseVersion },
          patch: { images: appendGalleryImages(images, uploaded) },
        });
      }
    } catch (error) {
      console.error('Failed to save photos:', error);
      found.push(errorMessage(error, 'Failed to save photos'));
    } finally {
      setStatus(null);
      setProblems(found);
    }
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    // Clear it so picking the same files again still fires a change.
    event.target.value = '';
    void handleFiles(picked);
  };

  return (
    <div className="page photos-page">
      {canEdit ? (
        <div className="photos-page__toolbar">
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={busy || count >= MAX_CRAG_IMAGES}
            onClick={() => fileInputRef.current?.click()}
          >
            <MdAddPhotoAlternate aria-hidden="true" /> Add photos
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept={TOPO_ACCEPT}
            multiple
            hidden
            aria-label="Photo files"
            onChange={handleInputChange}
          />
          {status ? (
            <p className="photos-page__status" role="status">
              {status}
            </p>
          ) : null}
        </div>
      ) : null}

      {problems.length > 0 ? (
        <div className="photos-page__problems" role="alert">
          {/* Two problems can read the same, such as two files with one name. */}
          {problems.map((problem, index) => (
            <p key={index}>{problem}</p>
          ))}
        </div>
      ) : null}

      {count === 0 ? (
        <p className="photos-page__empty">
          {canEdit
            ? 'No photos yet. Add photos of the crag, then set one as the cover to show it on the homepage.'
            : 'No photos yet.'}
        </p>
      ) : (
        <ul className="photos-page__grid">
          {images.map((image, index) => {
            const isCover = image.type === 'title';
            return (
              <li key={image.imageFile} className="photos-page__item">
                <button
                  type="button"
                  className="photos-page__open"
                  onClick={() => setViewerIndex(index)}
                >
                  <GalleryPhoto
                    className="photos-page__thumb"
                    sources={[getCragGalleryThumbUrl(crag.id, image.imageFile)]}
                    alt={photoLabel(index)}
                    loading="lazy"
                  />
                </button>
                {isCover ? <span className="photos-page__badge">Cover</span> : null}
                {canEdit ? (
                  <div className="photos-page__menu">
                    <GalleryPhotoMenu
                      index={index}
                      count={count}
                      isCover={isCover}
                      disabled={busy}
                      onToggleCover={() =>
                        void saveImages(toggleTitleImage(images, index), 'Failed to change the cover')
                      }
                      onMoveEarlier={() =>
                        void saveImages(moveTopoImage(images, index, -1), 'Failed to move photo')
                      }
                      onMoveLater={() =>
                        void saveImages(moveTopoImage(images, index, 1), 'Failed to move photo')
                      }
                      onDelete={() => void handleDelete(index)}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <PhotoViewerModal
        cragId={crag.id}
        photoLabel={photoLabel}
        images={images}
        index={viewerIndex}
        onIndexChange={setViewerIndex}
        onClose={() => setViewerIndex(null)}
      />
    </div>
  );
};

export default PhotosPage;
