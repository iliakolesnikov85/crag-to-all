import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCragApiUrl, getCragsApiUrl } from './api/client';
import { AppRoutes } from './App';
import { setAuthAccount, setAuthPending } from './auth/session';
import { signInTestUser } from './test/authAccount';
import { AppOnlineProvider } from './context/AppOnlineContext';
import { SAMPLE_CRAG_ID, sampleCragData, sampleCrags } from './test/fixtures/cragData';
import {
  headContent,
  insertPatchedHead,
  jsonResponse,
  requestUrl,
  withQueryClient,
} from './test/helpers';
import { getOfflineCragIndex, putOfflineCragIndex } from './utils/offline';

vi.mock('./components/MapWidget', () => ({
  default: () => null,
}));

// The overview's chart needs ResizeObserver, which jsdom does not have.
vi.mock('./components/GradeHistogram', () => ({
  default: () => null,
}));

/** Moves the rendered app to another path, as an in-app link would. */
let navigateApp: NavigateFunction = () => {};

function NavigateProbe() {
  navigateApp = useNavigate();
  return null;
}

function renderApp(path = '/') {
  return render(
    withQueryClient(
      <AppOnlineProvider>
        <MemoryRouter initialEntries={[path]}>
          <NavigateProbe />
          <AppRoutes />
        </MemoryRouter>
      </AppOnlineProvider>,
    ),
  );
}

function canonicalHref(): string | null | undefined {
  return document.head.querySelector('link[rel="canonical"]')?.getAttribute('href');
}

function robotsContents(): (string | null)[] {
  return [...document.head.querySelectorAll('meta[name="robots"]')].map((meta) => meta.getAttribute('content'));
}

function jsonLdTypes(): unknown[] {
  return [...document.head.querySelectorAll('script[type="application/ld+json"]')]
    .map((script) => (JSON.parse(script.textContent ?? '{}') as { '@type'?: unknown })['@type']);
}

function mockIndexOk(): void {
  vi.mocked(fetch).mockImplementation((input) => {
    const url = requestUrl(input);
    if (url === getCragsApiUrl()) {
      return Promise.resolve(jsonResponse(sampleCrags));
    }
    return Promise.reject(new Error(`unexpected fetch: ${url}`));
  });
}

// Restores console spies even when a test fails before its last line.
afterEach(() => {
  vi.restoreAllMocks();
});

describe('App load', () => {
  it('writes the crag index to IndexedDB on a successful fetch', async () => {
    mockIndexOk();
    renderApp('/');

    expect(await screen.findByText('Test Crag')).toBeInTheDocument();
    expect(await getOfflineCragIndex()).toEqual(sampleCrags);
  });

  it('replaces a signed-in offline index after the signed-out catalog loads', async () => {
    signInTestUser();
    const visible = { id: SAMPLE_CRAG_ID, cragName: 'Test Crag', published: true };
    const hidden = { id: 'draft', cragName: 'Draft Crag', published: false };
    let signedIn = true;
    vi.mocked(fetch).mockImplementation(() => (
      Promise.resolve(jsonResponse(signedIn ? [visible, hidden] : [visible]))
    ));

    renderApp('/');

    expect(await screen.findByRole('heading', { name: 'Draft Crag' })).toBeInTheDocument();
    expect(await getOfflineCragIndex()).toEqual([visible, hidden]);

    signedIn = false;
    act(() => {
      setAuthAccount(null);
    });

    expect(await screen.findByRole('heading', { name: 'Test Crag' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Draft Crag' })).not.toBeInTheDocument();
    expect(await getOfflineCragIndex()).toEqual([visible]);
  });

  it('uses the cached index and marks the network limited when fetch fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await putOfflineCragIndex(sampleCrags);
    vi.mocked(fetch).mockRejectedValue(new Error('index down'));

    renderApp('/');

    expect(await screen.findByText('Test Crag')).toBeInTheDocument();
    expect(await screen.findByText(/you are offline/i)).toBeInTheDocument();
  });

  it('stays online when the crag index returns 401', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await putOfflineCragIndex(sampleCrags);
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ error: 'unauthorized' }, 401));

    renderApp('/');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-in was rejected. Log out and log in again.',
    );
    expect(screen.queryByText(/you are offline/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('status', { name: /you're offline/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Test Crag')).not.toBeInTheDocument();
  });

  it('shows a message when the index is empty', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([]));

    renderApp('/');

    expect(
      await screen.findByText(
        /No crags available. Connect to the internet or download a crag for offline use first./,
      ),
    ).toBeInTheDocument();
  });

  it('does not open a crag when the url has no crag id', async () => {
    mockIndexOk();
    renderApp('/overview');

    expect(
      await screen.findByRole('heading', { name: 'Page Not Found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose a crag' })).toHaveAttribute(
      'href',
      '/',
    );
    expect(screen.queryByText('Loading crag data...')).not.toBeInTheDocument();
  });

  it('titles a route page from the sector and route in the url', async () => {
    const originalTitle = document.title;
    vi.mocked(fetch).mockImplementation((input) => {
      const url = requestUrl(input);
      if (url === getCragsApiUrl()) return Promise.resolve(jsonResponse(sampleCrags));
      if (url === getCragApiUrl(SAMPLE_CRAG_ID)) return Promise.resolve(jsonResponse(sampleCragData));
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });

    renderApp(`/${SAMPLE_CRAG_ID}/sector/${encodeURIComponent('main wall')}/${encodeURIComponent('classic')}`);

    await vi.waitFor(() => {
      expect(document.title).toBe('Classic - Main Wall | Test Crag Climbing');
    });
    document.title = originalTitle;
  });

  it('shows a load error when offline JSON fails and no pack is saved', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockImplementation((input) => {
      const url = requestUrl(input);
      if (url === getCragsApiUrl()) {
        return Promise.resolve(jsonResponse(sampleCrags));
      }
      if (url === getCragApiUrl(SAMPLE_CRAG_ID)) {
        return Promise.reject(new Error('no json'));
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });

    renderApp(`/${SAMPLE_CRAG_ID}`);

    expect(
      await screen.findByText(/Error: Failed to load crag data/),
    ).toBeInTheDocument();
    expect(warn).toHaveBeenCalled();
  });

  it('aborts the index fetch on unmount before writing IndexedDB', async () => {
    let resolveFetch: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { unmount } = renderApp('/');
    expect(screen.getByText('Loading crags list...')).toBeInTheDocument();
    unmount();

    await act(async () => {
      resolveFetch(jsonResponse(sampleCrags));
      await new Promise((r) => setTimeout(r, 25));
    });

    expect(await getOfflineCragIndex()).toBeUndefined();
  });

  it('keeps a crag page on the loading screen until sign-in is known', async () => {
    setAuthPending();
    vi.mocked(fetch).mockImplementation((input) => {
      const url = requestUrl(input);
      if (url === getCragsApiUrl()) {
        return Promise.resolve(jsonResponse(sampleCrags));
      }
      if (url === getCragApiUrl(SAMPLE_CRAG_ID)) {
        return Promise.resolve(jsonResponse(sampleCragData));
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });

    renderApp(`/${SAMPLE_CRAG_ID}/routes`);

    expect(screen.getByText('Loading crags list...')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Page Not Found' })).not.toBeInTheDocument();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();

    act(() => {
      signInTestUser();
    });

    expect(await screen.findByText('Classic')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Page Not Found' })).not.toBeInTheDocument();
  });

  it('keeps crag management on the loading screen until sign-in is known', async () => {
    setAuthPending();
    vi.mocked(fetch).mockImplementation(() => Promise.resolve(jsonResponse([])));

    renderApp('/admin/crag-manage');

    expect(screen.getByText('Loading crags list...')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Page Not Found' })).not.toBeInTheDocument();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();

    act(() => {
      signInTestUser();
    });

    expect(await screen.findByRole('button', { name: 'Add crag' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Page Not Found' })).not.toBeInTheDocument();
  });

  it('opens crag management from an empty catalog for a superadmin', async () => {
    signInTestUser();
    vi.mocked(fetch).mockImplementation(() => Promise.resolve(jsonResponse([])));
    renderApp('/admin/crag-manage');

    expect(await screen.findByRole('button', { name: 'Add crag' })).toBeInTheDocument();
    expect(screen.getByText('No crags yet.')).toBeInTheDocument();
  });

  it('opens the about page from the footer link path', async () => {
    mockIndexOk();
    renderApp('/about');

    expect(
      await screen.findByRole('heading', { name: 'About Roshka Team' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Created by Roshka Team' })).toHaveAttribute(
      'href',
      '/about',
    );
  });

  it('hides crag management from visitors who are not superadmins', async () => {
    mockIndexOk();
    renderApp('/admin/crag-manage');

    expect(await screen.findByRole('heading', { name: 'Page Not Found' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add crag' })).not.toBeInTheDocument();
  });
});

describe('App crag routes', () => {
  function mockCragOk(): void {
    vi.mocked(fetch).mockImplementation((input) => {
      const url = requestUrl(input);
      if (url === getCragsApiUrl()) return Promise.resolve(jsonResponse(sampleCrags));
      if (url === getCragApiUrl(SAMPLE_CRAG_ID)) return Promise.resolve(jsonResponse(sampleCragData));
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });
  }

  async function expectOverviewAtCragPath(): Promise<void> {
    await vi.waitFor(() => {
      const overviewLink = screen.getByRole('link', { name: 'Overview' });
      expect(overviewLink).toHaveAttribute('href', `/${SAMPLE_CRAG_ID}`);
      expect(overviewLink).toHaveClass('active');
      expect(canonicalHref()).toBe(`${window.location.origin}/${SAMPLE_CRAG_ID}`);
    });
    expect(document.title).toBe('Test Crag Climbing Guide');
  }

  it('shows the overview at the crag path', async () => {
    mockCragOk();
    renderApp(`/${SAMPLE_CRAG_ID}`);

    await expectOverviewAtCragPath();
  });

  it('sends the old overview path to the crag path', async () => {
    mockCragOk();
    renderApp(`/${SAMPLE_CRAG_ID}/overview`);

    await expectOverviewAtCragPath();
  });
});

describe('App head tags', () => {
  let restoreHead: () => void;

  beforeEach(() => {
    restoreHead = insertPatchedHead({
      title: 'Crag Explorer',
      description: 'Free climbing guidebooks.',
    });
  });

  afterEach(() => {
    restoreHead();
  });

  it('drops the last crag\'s head tags when the next path names no crag', async () => {
    vi.mocked(fetch).mockImplementation((input) => {
      const url = requestUrl(input);
      if (url === getCragsApiUrl()) return Promise.resolve(jsonResponse(sampleCrags));
      if (url === getCragApiUrl(SAMPLE_CRAG_ID)) return Promise.resolve(jsonResponse(sampleCragData));
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });
    renderApp(`/${SAMPLE_CRAG_ID}/routes`);

    await vi.waitFor(() => {
      expect(document.title).toBe('Test Crag Climbing Guide');
    });
    expect(headContent('meta[name="keywords"]')).toContain('Test Crag');
    expect(jsonLdTypes()).toEqual(['TouristAttraction']);

    act(() => {
      void navigateApp('/no-such-crag');
    });

    expect(await screen.findByRole('heading', { name: 'Page Not Found' })).toBeInTheDocument();
    expect(document.title).toBe('Page Not Found - Crag Explorer');
    expect(headContent('meta[name="description"]')).toBe("The page you're looking for doesn't exist.");
    expect(headContent('meta[name="keywords"]')).toBeUndefined();
    expect(jsonLdTypes()).toEqual([]);
    expect(canonicalHref()).toBeUndefined();
    expect(robotsContents()).toEqual(['noindex']);
  });

  it('drops the last page\'s head tags when the catalog has no crags', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse([]));
    renderApp('/about');

    expect(await screen.findByRole('heading', { name: 'About Roshka Team' })).toBeInTheDocument();
    expect(document.title).toBe('About the team - Crag Explorer');

    act(() => {
      void navigateApp('/');
    });

    expect(await screen.findByText(/No crags available/)).toBeInTheDocument();
    expect(document.title).toBe('Crag Explorer');
    expect(headContent('meta[name="description"]')).toBe(
      'Free climbing guidebooks. Topos, GPS, grades and seasons.',
    );
    expect(jsonLdTypes()).toEqual([]);
    expect(canonicalHref()).toBe(`${window.location.origin}/`);
  });

  it('writes the not-found head for a path under a crag that is no page of it', async () => {
    vi.mocked(fetch).mockImplementation((input) => {
      const url = requestUrl(input);
      if (url === getCragsApiUrl()) return Promise.resolve(jsonResponse(sampleCrags));
      if (url === getCragApiUrl(SAMPLE_CRAG_ID)) return Promise.resolve(jsonResponse(sampleCragData));
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });
    renderApp(`/${SAMPLE_CRAG_ID}/routes`);

    await vi.waitFor(() => {
      expect(document.title).toBe('Test Crag Climbing Guide');
    });

    act(() => {
      void navigateApp(`/${SAMPLE_CRAG_ID}/typo`);
    });

    expect(await screen.findByRole('heading', { name: 'Page Not Found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Overview' })).toHaveAttribute(
      'href',
      `/${SAMPLE_CRAG_ID}`,
    );
    expect(document.title).toBe('Page Not Found - Crag Explorer');
    expect(headContent('meta[name="keywords"]')).toBeUndefined();
    expect(jsonLdTypes()).toEqual([]);
    expect(canonicalHref()).toBeUndefined();
    expect(robotsContents()).toEqual(['noindex']);
  });

  it('keeps the patched shell\'s tags when the catalog fails on the first page', async () => {
    restoreHead();
    restoreHead = insertPatchedHead({
      title: 'Climbing in Georgia - Free Bouldering Guides | Test Crag',
      description: 'Free climbing guidebooks: Test Crag.',
      jsonLd: [{ '@type': 'WebSite' }, { '@type': 'ItemList' }],
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ error: 'unavailable' }, 503));

    renderApp('/');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(document.title).toBe('Climbing in Georgia - Free Bouldering Guides | Test Crag');
    expect(headContent('meta[name="description"]')).toBe('Free climbing guidebooks: Test Crag.');
    expect(jsonLdTypes()).toEqual(['WebSite', 'ItemList']);
    expect(canonicalHref()).toBeUndefined();
  });
});
