import React from 'react';
import {
  BrowserRouter as Router,
  Navigate,
  Routes,
  Route,
  matchPath,
  useLocation,
  useMatch,
} from 'react-router';
import { SITE_NAME, cragPagePath } from '@crag-to-all/shared-crag';
import './App.scss';
import { IndexHttpError } from './api/client';
import { useCragQuery } from './api/useCragQuery';
import { useCragsQuery } from './api/useCragsQuery';
import type { Crag, CragData } from './types';
import {
  OverviewPage,
  RoutesPage,
  MapPage,
  DescriptionPage,
  PhotosPage,
  SectorPage,
  RoutePage,
  DownloadPage,
  AboutPage,
  AuthorsPage,
  NotFound,
  Homepage,
  BetaVideos,
  CragManagePage,
  AuditPage,
  AscentsPage,
  ActivityPage,
} from './pages';
import { SeoDynamic, LoadingScreen, AppShell, ErrorBoundary, SavedCopyNotice } from './components';
import { AuthProvider } from './auth/AuthProvider';
import { AppOnlineProvider } from './context/AppOnlineContext';
import { ConfirmProvider } from './context/ConfirmContext';
import {
  CragContext,
  EMPTY_CRAG_CONTEXT,
  useCrag,
  type CragContextType,
} from './context/CragContext';
import { FilterContext, useFilterState } from './context/FilterContext';
import { useOnlineStatus } from './utils/browser/useOnlineStatus';
import { usePageHead, useSiteHead } from './utils/browser/usePageHead';

const NOT_FOUND_HEAD = {
  title: `Page Not Found - ${SITE_NAME}`,
  description: "The page you're looking for doesn't exist.",
  // Hosting answers every path with index.html and status 200, so this is a
  // soft 404. Noindex keeps it out of search, and no canonical names the bad URL.
  noindex: true,
};

/** The overview used to live here. Old links, bookmarks, and shortcuts still land on it. */
const OLD_OVERVIEW_PATH = '/:cragId/overview';

/** Every page of a crag. Any other path under a crag is not found. */
const CRAG_PAGES: readonly CragPage[] = [
  {
    path: '/',
    render: (cragData) => <OverviewPage description={cragData.description} sectors={cragData.sectors} />,
  },
  { path: '/routes', render: (cragData) => <RoutesPage sectors={cragData.sectors} /> },
  { path: '/map', render: (cragData) => <MapPage cragData={cragData} /> },
  {
    path: '/description',
    render: (cragData) => (
      <DescriptionPage description={cragData.description} version={cragData.version} />
    ),
  },
  {
    path: '/photos',
    render: (cragData) => <PhotosPage images={cragData.images ?? []} version={cragData.version} />,
  },
  { path: '/download', render: (cragData) => <DownloadPage cragData={cragData} /> },
  { path: '/authors', render: () => <AuthorsPage /> },
  { path: '/sector/:sectorName', render: (cragData) => <SectorPage sectors={cragData.sectors} /> },
  { path: '/sector/:sectorName/:routeName', render: (cragData) => <RoutePage sectors={cragData.sectors} /> },
  { path: '/beta-videos/:sectorName/:routeName', render: (cragData) => <BetaVideos sectors={cragData.sectors} /> },
];

interface CragPage {
  /** Relative to /:cragId. */
  path: string;
  render: (cragData: CragData) => React.ReactNode;
}

function cragContextValue(crag: Crag): CragContextType {
  return {
    crag,
    // `getUrl('')` is the crag's main page, `/roshka`, with no trailing slash.
    getUrl: (url: string) => {
      const path = url.startsWith('/') ? url : `/${url}`;
      return path === '/' ? cragPagePath(crag.id) : `${cragPagePath(crag.id)}${path}`;
    },
  };
}

function cragFromPath(pathname: string, crags: Crag[]): Crag | null {
  const segment = pathname.split('/')[1];
  return crags.find((crag) => crag.id === segment) ?? null;
}

function isCragPage(pathname: string): boolean {
  return CRAG_PAGES.some(({ path }) => matchPath(`/:cragId${path}`, pathname));
}

/**
 * NotFound for an id that is not a crag, or a path under a crag that is no
 * page of it. No SeoDynamic renders here, so this writes the head. Without it
 * the last page's tags would stay, or the crag's would be written.
 */
const PageNotFound: React.FC = () => {
  usePageHead(() => NOT_FOUND_HEAD, []);
  return <NotFound />;
};

const AppContent: React.FC = () => {
  const { crag, getUrl } = useCrag();
  const { pathname } = useLocation();
  // The page routes sit below this component, so read their params from the URL.
  const pageMatch = useMatch('/:cragId/sector/:sectorName/:routeName?');
  const { query: cragQuery, fromSavedCopy } = useCragQuery(crag.id || null);
  const online = useOnlineStatus();
  const filterContext = useFilterState();

  if (crag.id && matchPath(OLD_OVERVIEW_PATH, pathname)) {
    return <Navigate to={getUrl('')} replace />;
  }
  // Checked before loading, so the crag's head is never written for a bad path.
  if (!crag.id || !isCragPage(pathname)) return <PageNotFound />;

  let main: React.ReactNode;
  if (cragQuery.isPending) {
    main = <LoadingScreen message="Loading crag data..." />;
  } else if (cragQuery.isError) {
    const message = cragQuery.error instanceof Error
      ? cragQuery.error.message
      : 'Failed to load crag data';
    main = <div className="page">Error: {message}</div>;
  } else if (!cragQuery.data) {
    main = <div className="page">No data for this crag.</div>;
  } else {
    const cragData = cragQuery.data;
    main = (
      <>
        {/* Offline, the header badge already says so. */}
        {fromSavedCopy && online ? <SavedCopyNotice /> : null}
        <Routes>
          {CRAG_PAGES.map(({ path, render }) => (
            <Route key={path} path={path} element={render(cragData)} />
          ))}
        </Routes>
      </>
    );
  }

  return (
    <FilterContext.Provider value={filterContext}>
      <SeoDynamic
        crag={crag}
        cragData={cragQuery.data}
        currentSector={pageMatch?.params.sectorName}
        currentRoute={pageMatch?.params.routeName}
      />
      {main}
    </FilterContext.Provider>
  );
};

/**
 * The catalog failed to load, or has no crags, or the browser is offline with
 * none downloaded. On the first page of a visit the patched shell's tags stay;
 * after another page, the site head replaces that page's tags.
 */
const CatalogUnavailable: React.FC<{ error: IndexHttpError | null }> = ({ error }) => {
  useSiteHead();
  return (
    <div className="page">
      {error ? (
        <p role="alert">{error.message}</p>
      ) : (
        <p>No crags available. Connect to the internet or download a crag for offline use first.</p>
      )}
    </div>
  );
};

export const AppRoutes: React.FC = () => {
  const { pathname } = useLocation();
  const cragsQuery = useCragsQuery();
  const crags = cragsQuery.data ?? [];
  const crag = cragFromPath(pathname, crags);

  const indexError = cragsQuery.error instanceof IndexHttpError ? cragsQuery.error : null;
  const hasCatalog = !indexError && crags.length > 0;

  const page = cragsQuery.isPending ? (
    <LoadingScreen message="Loading crags list..." />
  ) : (
    <Routes>
      <Route path="/about" element={<AboutPage />} />
      <Route path="/admin/crag-manage" element={<CragManagePage />} />
      <Route path="/admin/audit" element={<AuditPage />} />
      <Route path="/admin/activity" element={<ActivityPage />} />
      <Route path="/me/ascents" element={<AscentsPage />} />
      {hasCatalog ? (
        <>
          <Route path="/" element={<Homepage crags={crags} />} />
          {/* AppContent shows PageNotFound when the id or the page is not known. */}
          <Route path="/:cragId/*" element={<AppContent />} />
        </>
      ) : (
        <Route path="*" element={<CatalogUnavailable error={indexError} />} />
      )}
    </Routes>
  );

  return (
    <CragContext.Provider value={crag ? cragContextValue(crag) : EMPTY_CRAG_CONTEXT}>
      <AppShell>
        <ErrorBoundary resetKey={pathname}>{page}</ErrorBoundary>
      </AppShell>
    </CragContext.Provider>
  );
};

const App: React.FC = () => (
  <AppOnlineProvider>
    <AuthProvider>
      <ConfirmProvider>
        <Router>
          <AppRoutes />
        </Router>
      </ConfirmProvider>
    </AuthProvider>
  </AppOnlineProvider>
);

export default App;
