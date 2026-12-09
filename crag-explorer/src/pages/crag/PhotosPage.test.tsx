import { MAX_CRAG_IMAGES } from '@crag-to-all/shared-crag';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchCrag, uploadCragGalleryImage } from '../../api/client';
import { canManageCrag } from '../../api/permissions';
import { createAppQueryClient, queryKeys } from '../../api/queryClient';
import { CragContext } from '../../context/CragContext';
import { sampleCragData } from '../../test/fixtures/cragData';
import { chooseConfirm, loadImage, setNavigatorOnLine, withQueryClient } from '../../test/helpers';
import type { Crag, CragData, CragImage } from '../../types';
import { getCragGalleryImageUrl, getCragGalleryThumbUrl } from '../../utils/storage/firebaseStorage';
import { TOPO_TYPE_ERROR } from '../../utils/media/topoImage';
import PhotosPage from './PhotosPage';

vi.mock('../../api/permissions', () => ({
  canManageCrag: vi.fn(() => true),
}));

vi.mock('../../api/client', () => ({
  patchCrag: vi.fn(),
  uploadCragGalleryImage: vi.fn(),
}));

const CRAG_ID = 'shulaveri';
const A = `${'a'.repeat(64)}.webp`;
const B = `${'b'.repeat(64)}.webp`;
const C = `${'c'.repeat(64)}.webp`;

const cragValue = {
  crag: { id: CRAG_ID, cragName: 'Shulaveri', published: true },
  getUrl: (url: string) => url,
};

const gallery: CragImage[] = [{ imageFile: A }, { imageFile: B, type: 'title' }];

function jpegFile(name: string): File {
  const bytes = new Uint8Array(12);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  return new File([bytes], name, { type: 'image/jpeg' });
}

function renderPage(
  images: CragImage[] = gallery,
  version: number | undefined = 3,
  crag: Crag = cragValue.crag,
) {
  const client = createAppQueryClient();
  client.setQueryData<CragData>(queryKeys.crag(CRAG_ID), { ...sampleCragData, images, version });
  client.setQueryData<Crag[]>(queryKeys.crags(null), [crag]);
  render(
    withQueryClient(
      <CragContext.Provider value={{ ...cragValue, crag }}>
        <PhotosPage images={images} version={version} />
      </CragContext.Provider>,
      client,
    ),
  );
  return client;
}

function chooseMenuItem(photoLabel: string, item: string): void {
  fireEvent.click(screen.getByRole('button', { name: `${photoLabel} options` }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
}

function echoImagesPatch(version = 4): void {
  vi.mocked(patchCrag).mockImplementation(async (_cragId, _version, patch) => ({
    images: patch.images?.slice(),
    version,
  }));
}

describe('PhotosPage', () => {
  beforeEach(() => {
    vi.mocked(canManageCrag).mockReturnValue(true);
    vi.mocked(patchCrag).mockReset();
    vi.mocked(uploadCragGalleryImage).mockReset();
  });

  afterEach(() => {
    setNavigatorOnLine(true);
  });

  it('shows thumbnails in order and marks the cover', () => {
    renderPage();

    const thumbs = screen.getAllByRole('img');
    expect(thumbs.map((img) => img.getAttribute('src'))).toEqual([
      getCragGalleryThumbUrl(CRAG_ID, A),
      getCragGalleryThumbUrl(CRAG_ID, B),
    ]);
    expect(thumbs[0]).toHaveAttribute('alt', 'Shulaveri, photo 1 of 2');
    const coverItem = screen.getByRole('button', { name: 'Shulaveri, photo 2 of 2' }).closest('li');
    expect(within(coverItem as HTMLElement).getByText('Cover')).toBeInTheDocument();
  });

  it('opens the full photo and steps with buttons and arrow keys', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Shulaveri, photo 1 of 2' }));

    const dialog = screen.getByRole('dialog', { name: 'Photo 1 of 2' });
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', getCragGalleryImageUrl(CRAG_ID, A));
    expect(within(dialog).getByRole('button', { name: 'Previous' })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('dialog', { name: 'Photo 2 of 2' })).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('img')).toHaveAttribute(
      'src',
      getCragGalleryImageUrl(CRAG_ID, B),
    );

    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(screen.getByRole('dialog', { name: 'Photo 1 of 2' })).toBeInTheDocument();
  });

  it('links to the full-size photo in a new tab', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Shulaveri, photo 2 of 2' }));

    const link = within(screen.getByRole('dialog')).getByRole('link', { name: 'Open original' });
    expect(link).toHaveAttribute('href', getCragGalleryImageUrl(CRAG_ID, B));
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('zooms the full photo once it loads, and a new photo starts unzoomed', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Shulaveri, photo 1 of 2' }));

    const dialog = screen.getByRole('dialog', { name: 'Photo 1 of 2' });
    expect(within(dialog).queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument();
    loadImage(within(dialog).getByRole('img'), 1600, 1200);
    expect(within(dialog).getByRole('button', { name: 'Zoom in' })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: 'Zoom out' })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Photo 2 of 2' })).queryByRole('button', { name: 'Zoom in' }),
    ).not.toBeInTheDocument();
  });

  it('falls back to the thumbnail, then says the photo is not saved offline', () => {
    setNavigatorOnLine(false);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Shulaveri, photo 1 of 2' }));

    const dialog = screen.getByRole('dialog', { name: 'Photo 1 of 2' });
    fireEvent.error(within(dialog).getByRole('img'));
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', getCragGalleryThumbUrl(CRAG_ID, A));
    fireEvent.error(within(dialog).getByRole('img'));
    expect(within(dialog).getByText('Photo not available offline')).toBeInTheDocument();
  });

  it('shows no edit controls to a visitor', () => {
    vi.mocked(canManageCrag).mockReturnValue(false);
    renderPage();

    expect(screen.queryByRole('button', { name: /Add photos/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /options$/ })).not.toBeInTheDocument();
  });

  it('lets a manager of an extracted crag edit its photos', async () => {
    echoImagesPatch();
    renderPage(gallery, 3, { ...cragValue.crag, source: 'external' });

    expect(canManageCrag).toHaveBeenCalledWith(CRAG_ID);
    expect(screen.getByRole('button', { name: /Add photos/ })).toBeInTheDocument();
    chooseMenuItem('Photo 1 of 2', 'Move later');

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, { images: [gallery[1], gallery[0]] });
    });
  });

  it('says when there are no images', () => {
    vi.mocked(canManageCrag).mockReturnValue(false);
    renderPage([]);

    expect(screen.getByText('No photos yet.')).toBeInTheDocument();
  });

  it('uploads the valid files, saves them in one PATCH, and names the rejected ones', async () => {
    vi.mocked(uploadCragGalleryImage).mockResolvedValue({ imageFile: C });
    echoImagesPatch();
    renderPage();

    fireEvent.change(screen.getByLabelText('Photo files'), {
      target: { files: [jpegFile('crag.jpg'), new File(['not-an-image!'], 'notes.txt')] },
    });

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, {
        images: [...gallery, { imageFile: C }],
      });
    });
    expect(uploadCragGalleryImage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(uploadCragGalleryImage).mock.calls[0][1].name).toBe('crag.jpg');
    expect(await screen.findByRole('alert')).toHaveTextContent(`notes.txt: ${TOPO_TYPE_ERROR}`);
  });

  it('keeps going when one upload fails and reports it', async () => {
    vi.mocked(uploadCragGalleryImage)
      .mockRejectedValueOnce(new Error('Image must be at most 10MB'))
      .mockResolvedValueOnce({ imageFile: C });
    echoImagesPatch();
    renderPage();

    fireEvent.change(screen.getByLabelText('Photo files'), {
      target: { files: [jpegFile('big.jpg'), jpegFile('ok.jpg')] },
    });

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, {
        images: [...gallery, { imageFile: C }],
      });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('big.jpg: Image must be at most 10MB');
  });

  it('uploads only as many photos as fit in the gallery', async () => {
    const nearlyFull: CragImage[] = Array.from({ length: MAX_CRAG_IMAGES - 1 }, (_, index) => ({
      imageFile: `${index.toString(16).padStart(64, '0')}.webp`,
    }));
    vi.mocked(uploadCragGalleryImage).mockResolvedValueOnce({ imageFile: C });
    echoImagesPatch();
    renderPage(nearlyFull);

    fireEvent.change(screen.getByLabelText('Photo files'), {
      target: { files: [jpegFile('first.jpg'), jpegFile('second.jpg')] },
    });

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, {
        images: [...nearlyFull, { imageFile: C }],
      });
    });
    expect(uploadCragGalleryImage).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only 1 more photo fits in the gallery.',
    );
  });

  it('sets a new cover, clears the old one, and refreshes the catalog', async () => {
    echoImagesPatch();
    const client = renderPage();

    chooseMenuItem('Photo 1 of 2', 'Set as cover');

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, {
        images: [{ imageFile: A, type: 'title' }, { imageFile: B }],
      });
    });
    await waitFor(() => {
      expect(client.getQueryState(queryKeys.crags(null))?.isInvalidated).toBe(true);
    });
    expect(client.getQueryData<CragData>(queryKeys.crag(CRAG_ID))).toMatchObject({
      version: 4,
      images: [{ imageFile: A, type: 'title' }, { imageFile: B }],
    });
  });

  it('removes the cover mark from the cover', async () => {
    echoImagesPatch();
    renderPage();

    chooseMenuItem('Photo 2 of 2', 'Remove cover');

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, {
        images: [{ imageFile: A }, { imageFile: B }],
      });
    });
  });

  it('moves a photo later', async () => {
    echoImagesPatch();
    renderPage();

    chooseMenuItem('Photo 1 of 2', 'Move later');

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, {
        images: [gallery[1], gallery[0]],
      });
    });
  });

  it('deletes a photo only after confirmation', async () => {
    echoImagesPatch();
    renderPage();

    chooseMenuItem('Photo 1 of 2', 'Delete photo');
    chooseConfirm('Delete photo', 'Delete');

    await waitFor(() => {
      expect(patchCrag).toHaveBeenCalledWith(CRAG_ID, 3, { images: [gallery[1]] });
    });
  });

  it('shows the server message when a save fails', async () => {
    vi.mocked(patchCrag).mockRejectedValue(
      new Error('This crag was updated somewhere else. Reload the page and try again.'),
    );
    renderPage();

    chooseMenuItem('Photo 1 of 2', 'Move later');

    expect(await screen.findByRole('alert')).toHaveTextContent('updated somewhere else');
  });
});
