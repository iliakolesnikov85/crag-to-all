import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHomepageSeo, renderHeadTags } from '@crag-to-all/shared-crag';
import { getCragApiUrl } from '../api/client';
import SeoDynamic from '../components/layout/SeoDynamic';
import { AppOnlineProvider } from '../context/AppOnlineContext';
import { SAMPLE_CRAG_ID } from '../test/fixtures/cragData';
import {
  headContent,
  insertPatchedHead,
  jsonResponse,
  managedHeadTags,
  requestUrl,
  setNavigatorOnLine,
} from '../test/helpers';
import { CRAG_DATA_PROTOCOL, type Crag } from '../types';
import { getCragGalleryThumbUrl } from '../utils/storage/firebaseStorage';
import {
  getOfflineManifest,
  putOfflineManifest,
  type OfflineCragManifest,
} from '../utils/offline';
import { groupCragsByCountry } from '../utils/groupCragsByCountry';
import Homepage from './Homepage';

const DOWNLOADED: Crag = { id: SAMPLE_CRAG_ID, cragName: 'Test Crag', published: true };
const UNDOWNLOADED: Crag = {
  id: 'other-crag',
  cragName: 'Other Crag',
  published: true,
  description: 'Sandstone bouldering with short approaches and plenty of new lines.',
};
const crags = [DOWNLOADED, UNDOWNLOADED];

function manifest(
  overrides: Partial<OfflineCragManifest> & Pick<OfflineCragManifest, 'cragId'>,
): OfflineCragManifest {
  return {
    cragName: overrides.cragId,
    imageFiles: [],
    downloadedAt: 1,
    lastSyncedAt: 2,
    contentHash: 'abc',
    ...overrides,
  };
}

function renderHomepage() {
  return render(
    <AppOnlineProvider>
      <MemoryRouter>
        <Homepage crags={crags} />
      </MemoryRouter>
    </AppOnlineProvider>,
  );
}

describe('Homepage offline disable', () => {
  it('keeps undownloaded crags clickable while online', async () => {
    renderHomepage();

    expect(
      await screen.findByRole('link', { name: /Test Crag/ }),
    ).toHaveAttribute('href', `/${SAMPLE_CRAG_ID}`);
    expect(screen.getByRole('link', { name: /Other Crag/ })).toHaveAttribute(
      'href',
      '/other-crag',
    );
    expect(screen.queryByText(/You are offline/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Sandstone bouldering/)).toBeInTheDocument();
    expect(
      screen.getByText('Test Crag').closest('.crag-card')?.querySelector('.crag-card__body'),
    ).toBeNull();
    expect(screen.queryByText('Unpublished')).not.toBeInTheDocument();
  });

  it('shows an Unpublished badge on cards for unpublished crags', () => {
    const unpublished: Crag = {
      id: 'draft-crag',
      cragName: 'Draft Crag',
      published: false,
    };

    render(
      <AppOnlineProvider>
        <MemoryRouter>
          <Homepage crags={[DOWNLOADED, unpublished]} />
        </MemoryRouter>
      </AppOnlineProvider>,
    );

    const badge = screen.getByText('Unpublished');
    expect(badge.closest('.crag-card')).toHaveTextContent('Draft Crag');
    expect(screen.getByText('Test Crag').closest('.crag-card')).not.toHaveTextContent(
      'Unpublished',
    );
  });

  it('disables undownloaded crags while offline and leaves saved ones openable', async () => {
    setNavigatorOnLine(false);
    await putOfflineManifest(
      manifest({ cragId: SAMPLE_CRAG_ID, cragName: 'Test Crag' }),
    );

    renderHomepage();

    expect(
      await screen.findByRole('link', { name: /Test Crag/ }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByRole('link', { name: /Other Crag/ }),
      ).not.toBeInTheDocument();
    });

    const disabledCard = screen.getByText('Other Crag').closest('.crag-card');
    expect(disabledCard).toHaveClass('crag-card--disabled');
    expect(
      screen.getByText('Other Crag').closest('.crag-card__link'),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(/You are offline/i)).toBeInTheDocument();
  });
});

describe('Homepage saved packs of crags not in the list', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  it('checks only listed crags for updates, and removes an old pack of a crag not in the list', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockImplementation(async () => jsonResponse({ contentHash: 'abc' }));
    const recent = Date.now() - DAY_MS;
    const current = { protocolVersion: CRAG_DATA_PROTOCOL, lastSyncedAt: recent };
    await putOfflineManifest(manifest({ cragId: SAMPLE_CRAG_ID, ...current }));
    await putOfflineManifest(manifest({ cragId: 'gone-crag', ...current, lastSyncedAt: 1 }));
    await putOfflineManifest(manifest({ cragId: 'hidden-crag', ...current }));

    renderHomepage();

    await waitFor(async () => {
      expect(await getOfflineManifest('gone-crag')).toBeUndefined();
    });
    await waitFor(() => {
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Crag "hidden-crag" is saved for offline use but is not in the crag list'),
      );
    });
    expect(await getOfflineManifest('hidden-crag')).toBeDefined();
    const fetched = vi.mocked(fetch).mock.calls.map(([input]) => requestUrl(input));
    expect(fetched).toContain(`${getCragApiUrl(SAMPLE_CRAG_ID)}/content-hash`);
    expect(fetched.filter((url) => /gone-crag|hidden-crag/.test(url))).toEqual([]);
  });
});

describe('Homepage card image', () => {
  const COVER = `${'c'.repeat(64)}.webp`;

  function cardImage(name: string): HTMLImageElement {
    const image = screen.getByText(name).closest('.crag-card')?.querySelector('img.crag-card__bg');
    if (!(image instanceof HTMLImageElement)) throw new Error(`no card image for ${name}`);
    return image;
  }

  function renderCards(list: Crag[]) {
    render(
      <AppOnlineProvider>
        <MemoryRouter>
          <Homepage crags={list} />
        </MemoryRouter>
      </AppOnlineProvider>,
    );
  }

  it("shows the gallery cover's thumbnail when the crag has one", () => {
    renderCards([{ ...DOWNLOADED, titleImage: COVER }, UNDOWNLOADED]);

    expect(cardImage('Test Crag').getAttribute('src')).toBe(
      getCragGalleryThumbUrl(SAMPLE_CRAG_ID, COVER),
    );
    expect(cardImage('Other Crag').getAttribute('src')).toBe('/icon.svg');
  });

  it('falls back to the app icon when the cover fails to load', () => {
    renderCards([{ ...DOWNLOADED, titleImage: COVER }]);

    fireEvent.error(cardImage('Test Crag'));
    expect(cardImage('Test Crag').getAttribute('src')).toBe('/icon.svg');
    fireEvent.error(cardImage('Test Crag'));
    expect(cardImage('Test Crag').getAttribute('src')).toBe('/icon.svg');
  });
});

describe('Homepage country groups', () => {
  const france: Crag = {
    id: 'font',
    cragName: 'Fontainebleau',
    published: true,
    country: 'FR',
  };
  const georgia: Crag = {
    id: 'roshka',
    cragName: 'Roshka',
    published: true,
    country: 'GE',
  };
  const unknown: Crag = {
    id: 'mystery',
    cragName: 'Mystery Crag',
    published: true,
  };

  it('puts the country with the same domain as the site first', () => {
    const names = groupCragsByCountry(
      [france, unknown, georgia],
      'roshkaclimb.ge',
    ).map((group) => group.name);

    expect(names).toEqual(['Georgia', 'France', 'Other']);
    expect(groupCragsByCountry([georgia, france], 'roshkaclimb.ge')[0].crags.map((crag) => crag.id))
      .toEqual(['roshka']);
  });

  it('keeps country order by name when the site domain matches none', () => {
    const names = groupCragsByCountry([georgia, france, unknown], 'localhost')
      .map((group) => group.name);

    expect(names).toEqual(['France', 'Georgia', 'Other']);
  });

  it('shows the guidebook title and the country name with its flag', () => {
    render(
      <AppOnlineProvider>
        <MemoryRouter>
          <Homepage crags={[france, georgia]} />
        </MemoryRouter>
      </AppOnlineProvider>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Free Climbing Guidebooks',
    );
    const countryHeadings = screen.getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent);
    expect(countryHeadings).toEqual(['France', 'Georgia']);
    const flags = document.querySelectorAll('.crag-country__flag');
    expect(flags[0]).toHaveAttribute('src', expect.stringContaining('flags/fr.svg'));
    expect(flags[1]).toHaveAttribute('src', expect.stringContaining('flags/ge.svg'));
  });

  it('keeps the guidebook title when every published crag is in one country', () => {
    const draft: Crag = {
      id: 'font',
      cragName: 'Font',
      published: false,
      country: 'FR',
    };

    render(
      <AppOnlineProvider>
        <MemoryRouter>
          <Homepage crags={[georgia, draft]} />
        </MemoryRouter>
      </AppOnlineProvider>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Free Climbing Guidebooks');
  });
});

describe('Homepage head tags', () => {
  const roshka: Crag = {
    id: 'roshka',
    cragName: 'Roshka',
    published: true,
    country: 'GE',
  };
  let restoreHead: () => void;

  beforeEach(() => {
    // What a sector page leaves behind before the user goes back to `/`.
    restoreHead = insertPatchedHead({
      title: 'A Sector - Roshka Climbing Guide',
      description: 'A sector at Roshka. 8 boulder problems.',
    });
    // Earlier tests in this file leave a canonical link in the head. Keep only
    // the one a sector page leaves behind.
    document.head.querySelectorAll('link[rel="canonical"]').forEach((link) => link.remove());
    const stale = document.createElement('link');
    stale.rel = 'canonical';
    stale.href = `${window.location.origin}/roshka/sector/A`;
    document.head.appendChild(stale);
  });

  afterEach(() => {
    restoreHead();
  });

  it('puts the homepage title, description, and canonical back', () => {
    render(
      <AppOnlineProvider>
        <MemoryRouter>
          <Homepage crags={[roshka]} />
        </MemoryRouter>
      </AppOnlineProvider>,
    );

    const seo = buildHomepageSeo([roshka], window.location.origin);
    expect(document.title).toBe(seo.title);
    expect(headContent('meta[name="description"]')).toBe(seo.description);
    expect(headContent('meta[property="og:description"]')).toBe(seo.description);
    expect(headContent('meta[property="og:title"]')).toBe(seo.title);
    const links = document.head.querySelectorAll('link[rel="canonical"]');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', `${window.location.origin}/`);
  });

  const georgia: Crag = {
    ...roshka,
    description: 'Granite in the Caucasus.',
    routeStats: {
      routeCount: 12,
      typeCounts: { Boulder: 12 },
      gradeRanges: [{ type: 'Boulder', min: '5+', max: '8A+' }],
      latitude: 42.55,
      longitude: 44.87,
      season: 'June to October',
      altitude: '2500m',
    },
  };

  function renderHome() {
    return render(
      <AppOnlineProvider>
        <MemoryRouter>
          <Homepage crags={[georgia]} />
        </MemoryRouter>
      </AppOnlineProvider>,
    );
  }

  it('writes the same head tags the patch script writes into the shell', () => {
    renderHome();

    const patched = renderHeadTags(buildHomepageSeo([georgia], window.location.origin));
    expect(managedHeadTags()).toEqual(patched);
    expect(headContent('meta[name="keywords"]')).toBe(
      'Roshka bouldering, Roshka climbing, Roshka guidebook',
    );
    const list = document.head.querySelectorAll('script[type="application/ld+json"]')[1];
    expect(list.textContent).toContain('"latitude":42.55');
    expect(list.textContent).toContain('"value":"June to October"');
    expect(list.textContent).toContain('"value":"2500m"');
  });

  it('leaves one copy of each tag after going to a crag page and back', () => {
    renderHome().unmount();
    render(
      <MemoryRouter initialEntries={['/roshka']}>
        <SeoDynamic crag={georgia} />
      </MemoryRouter>,
    ).unmount();
    renderHome();

    expect(managedHeadTags()).toEqual(
      renderHeadTags(buildHomepageSeo([georgia], window.location.origin)),
    );
  });
});
