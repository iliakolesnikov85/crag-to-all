import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { headContent, insertPatchedHead } from '../../test/helpers';
import { usePageHead, useSiteHead, type PageHead } from './usePageHead';

const Page: React.FC<{ build: () => PageHead; deps?: unknown[] }> = ({ build, deps = [] }) => {
  // A test harness: each test passes its own deps through, as callers of the hook do.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const head = usePageHead(build, deps);
  return <h1>{head?.title ?? 'No head'}</h1>;
};

const SitePage: React.FC = () => {
  useSiteHead();
  return <h1>Site page</h1>;
};

let navigate: NavigateFunction = () => {};

function NavigateProbe() {
  navigate = useNavigate();
  return null;
}

function renderPage(build: () => PageHead) {
  return render(
    <MemoryRouter initialEntries={['/roshka']}>
      <Page build={build} />
    </MemoryRouter>,
  );
}

/** Opens /roshka, whose head builds, then lets the test move to /about. */
function renderAfterCragPage(about: React.ReactNode) {
  render(
    <MemoryRouter initialEntries={['/roshka']}>
      <NavigateProbe />
      <Routes>
        <Route
          path="/roshka"
          element={(
            <Page
              build={() => ({
                title: 'Roshka Climbing Guide',
                description: 'Granite.',
                keywords: ['Roshka bouldering'],
                jsonLd: [{ '@type': 'TouristAttraction' }],
              })}
            />
          )}
        />
        <Route path="/about" element={about} />
      </Routes>
    </MemoryRouter>,
  );
  expect(document.title).toBe('Roshka Climbing Guide');
  act(() => {
    void navigate('/about');
  });
}

/** Renders each page at its path and opens the first, so a test can move between them with `goTo`. */
function renderPages(pages: [path: string, element: React.ReactNode][]) {
  render(
    <MemoryRouter initialEntries={[pages[0][0]]}>
      <NavigateProbe />
      <Routes>
        {pages.map(([path, element]) => <Route key={path} path={path} element={element} />)}
      </Routes>
    </MemoryRouter>,
  );
}

function goTo(path: string): void {
  act(() => {
    void navigate(path);
  });
}

function canonicalHref(): string | null | undefined {
  return document.head.querySelector('link[rel="canonical"]')?.getAttribute('href');
}

function robotsContents(): (string | null)[] {
  return [...document.head.querySelectorAll('meta[name="robots"]')].map((meta) => meta.getAttribute('content'));
}

function expectSiteHead(path: string): void {
  expect(document.title).toBe('Crag Explorer');
  expect(headContent('meta[name="description"]')).toBe(
    'Free climbing guidebooks. Topos, GPS, grades and seasons.',
  );
  expect(headContent('meta[name="keywords"]')).toBeUndefined();
  expect(document.head.querySelector('script[type="application/ld+json"]')).toBeNull();
  expect(canonicalHref()).toBe(`${window.location.origin}${path}`);
}

describe('usePageHead', () => {
  let restoreHead: () => void;

  beforeEach(() => {
    restoreHead = insertPatchedHead({
      title: 'Crag Explorer Shell',
      description: 'Free climbing guidebooks.',
    });
  });

  afterEach(() => {
    restoreHead();
    vi.restoreAllMocks();
  });

  it('writes the built head and returns it', () => {
    renderPage(() => ({ title: 'Roshka Climbing Guide', description: 'Granite.' }));

    expect(screen.getByRole('heading')).toHaveTextContent('Roshka Climbing Guide');
    expect(document.title).toBe('Roshka Climbing Guide');
    expect(headContent('meta[name="description"]')).toBe('Granite.');
    expect(canonicalHref()).toBe(`${window.location.origin}/roshka`);
  });

  it('writes the head\'s own preview image, or the site image when it has none', () => {
    const { unmount } = renderPage(() => ({
      title: 'Roshka Climbing Guide',
      description: 'Granite.',
      image: 'https://storage.example/cover.webp',
    }));
    expect(headContent('meta[property="og:image"]')).toBe('https://storage.example/cover.webp');
    unmount();

    renderPage(() => ({ title: 'About', description: 'About the site.' }));
    expect(headContent('meta[property="og:image"]')).toBe(`${window.location.origin}/header-bg.png`);
  });

  it('builds the head again only when a dependency changes', () => {
    const build = vi.fn(() => ({ title: 'Roshka Climbing Guide', description: 'Granite.' }));
    const { rerender } = render(
      <MemoryRouter initialEntries={['/roshka']}>
        <Page build={build} deps={['roshka']} />
      </MemoryRouter>,
    );
    rerender(
      <MemoryRouter initialEntries={['/roshka']}>
        <Page build={build} deps={['roshka']} />
      </MemoryRouter>,
    );
    expect(build).toHaveBeenCalledTimes(1);

    rerender(
      <MemoryRouter initialEntries={['/roshka']}>
        <Page build={build} deps={['kazbegi']} />
      </MemoryRouter>,
    );
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('keeps the patched shell\'s tags and sets no canonical when the first page\'s head throws', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderPage(() => {
      throw new SyntaxError('Invalid regular expression: invalid group specifier name');
    });

    expect(screen.getByRole('heading')).toHaveTextContent('No head');
    expect(document.title).toBe('Crag Explorer Shell');
    expect(headContent('meta[name="description"]')).toBe('Free climbing guidebooks.');
    expect(canonicalHref()).toBeUndefined();
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('Could not build the page head tags'),
      expect.any(SyntaxError),
    );
  });

  it('writes the site head, not the last page\'s tags, when a later page\'s head throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    renderAfterCragPage(
      <Page
        // Another page: without a key React would reuse the crag page's hook and its memo.
        key="about"
        build={() => {
          throw new SyntaxError('Invalid regular expression: invalid group specifier name');
        }}
      />,
    );

    expect(screen.getByRole('heading')).toHaveTextContent('No head');
    expectSiteHead('/about');
  });
});

describe('useSiteHead', () => {
  let restoreHead: () => void;

  beforeEach(() => {
    restoreHead = insertPatchedHead({
      title: 'Crag Explorer Shell',
      description: 'Free climbing guidebooks.',
      keywords: ['Roshka bouldering'],
    });
  });

  afterEach(() => {
    restoreHead();
  });

  it('keeps the patched shell\'s tags on the first page of a visit', () => {
    render(
      <MemoryRouter initialEntries={['/roshka']}>
        <SitePage />
      </MemoryRouter>,
    );

    expect(document.title).toBe('Crag Explorer Shell');
    expect(headContent('meta[name="keywords"]')).toBe('Roshka bouldering');
    expect(canonicalHref()).toBeUndefined();
  });

  it('replaces the last page\'s tags with the site head', () => {
    renderAfterCragPage(<SitePage />);

    expect(screen.getByRole('heading')).toHaveTextContent('Site page');
    expectSiteHead('/about');
  });
});

describe('usePageHead with noindex', () => {
  let restoreHead: () => void;

  // Keys keep React from reusing one page's hook, and its memo, for the other.
  const cragPage = <Page key="crag" build={() => ({ title: 'Roshka Climbing Guide', description: 'Granite.' })} />;
  const notFoundPage = (
    <Page
      key="not-found"
      build={() => ({ title: 'Page Not Found - Crag Explorer', description: 'Missing.', noindex: true })}
    />
  );

  beforeEach(() => {
    restoreHead = insertPatchedHead({
      title: 'Crag Explorer Shell',
      description: 'Free climbing guidebooks.',
    });
  });

  afterEach(() => {
    restoreHead();
  });

  it('writes a noindex tag and no canonical on the first page of a visit', () => {
    renderPages([['/no-such-crag', notFoundPage]]);

    expect(document.title).toBe('Page Not Found - Crag Explorer');
    expect(canonicalHref()).toBeUndefined();
    expect(robotsContents()).toEqual(['noindex']);
  });

  it('drops the canonical the last page set', () => {
    renderPages([['/roshka', cragPage], ['/no-such-crag', notFoundPage]]);
    expect(canonicalHref()).toBe(`${window.location.origin}/roshka`);

    goTo('/no-such-crag');

    expect(document.title).toBe('Page Not Found - Crag Explorer');
    expect(canonicalHref()).toBeUndefined();
    expect(robotsContents()).toEqual(['noindex']);
  });

  it('drops its noindex tag, and keeps the shell\'s robots tag, when the next page sets a canonical', () => {
    document.head.insertAdjacentHTML('beforeend', '<meta name="robots" content="noindex, nofollow">');
    renderPages([['/no-such-crag', notFoundPage], ['/roshka', cragPage]]);
    expect(robotsContents()).toEqual(['noindex, nofollow', 'noindex']);

    goTo('/roshka');

    expect(document.title).toBe('Roshka Climbing Guide');
    expect(robotsContents()).toEqual(['noindex, nofollow']);
    expect(canonicalHref()).toBe(`${window.location.origin}/roshka`);
  });

  it('lets a later page with no head write the site head over it', () => {
    renderPages([['/no-such-crag', notFoundPage], ['/about', <SitePage />]]);

    goTo('/about');

    expectSiteHead('/about');
    expect(robotsContents()).toEqual([]);
  });
});
