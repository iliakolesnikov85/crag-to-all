import type { ReactNode } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { loadImage } from '../../test/helpers';
import type { Route, Sector } from '../../types';
import SectorView from './SectorView';

const CRAG_ID = 'test-crag';
const WALL = 'wall.jpg';

const sector: Sector = {
  name: 'Main Wall',
  geo: null,
  routes: [makeRoute('Classic', 0, 0.3), makeRoute('Arete', 1, 0.6)],
  images: [{ imageFile: WALL }],
};

const classicWithVideo: Route = {
  ...sector.routes[0],
  tags: ['Video beta', 'Crimpers'],
  videos: [{ url: 'https://www.youtube.com/embed/abc', addedBy: 'Ada' }],
};

const sectorWithVideo: Sector = { ...sector, routes: [classicWithVideo, sector.routes[1]] };

function makeRoute(name: string, routeIndex: number, x: number): Route {
  return {
    id: name,
    name,
    grade: '6a',
    sectorName: 'Main Wall',
    description: '',
    tags: [],
    images: [
      {
        imageFile: WALL,
        routeIndex,
        line: [
          { x, y: 0.9 },
          { x, y: 0.1 },
        ],
      },
    ],
  };
}

function getImageUrl(cragId: string, imageFile: string): string {
  return `https://storage.test/${cragId}/${imageFile}`;
}

function createLink(to: string, children: ReactNode, title?: string): ReactNode {
  return <a href={to} title={title}>{children}</a>;
}

function renderSectorView(props: { printMode?: boolean; route?: Route; sector?: Sector } = {}) {
  return render(
    <SectorView cragId={CRAG_ID} sector={sector} getImageUrl={getImageUrl} createLink={createLink} {...props} />,
  );
}

function routeItem(name: string): HTMLElement {
  return screen.getByText(name).closest('li') as HTMLElement;
}

describe('SectorView topo zoom', () => {
  it('opens the topo with its lines from the zoom button', () => {
    renderSectorView();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom topo 1' }));

    const dialog = screen.getByRole('dialog', { name: 'Topo 1 of 1' });
    const topo = within(dialog).getByRole('img', { name: 'Topo 1' });
    expect(topo).toHaveAttribute('src', getImageUrl(CRAG_ID, WALL));
    expect(dialog.querySelectorAll('.route-line')).toHaveLength(2);

    // Zoom starts once the photo's size is known.
    expect(within(dialog).queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument();
    loadImage(topo, 1600, 1200);
    expect(within(dialog).getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
  });

  it('links to the topo photo in a new tab', () => {
    renderSectorView();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom topo 1' }));

    const link = within(screen.getByRole('dialog')).getByRole('link', { name: 'Open original' });
    expect(link).toHaveAttribute('href', getImageUrl(CRAG_ID, WALL));
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('opens the topo when the photo is clicked, and closes it', () => {
    renderSectorView();

    fireEvent.click(screen.getByRole('img', { name: 'Topo 1' }));
    const dialog = screen.getByRole('dialog', { name: 'Topo 1 of 1' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('highlights a route in the list when its number is clicked in the viewer', () => {
    renderSectorView();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom topo 1' }));
    const dialog = screen.getByRole('dialog', { name: 'Topo 1 of 1' });

    fireEvent.click(within(dialog).getByText('2'));

    expect(routeItem('Arete')).toHaveClass('highlighted');
    expect(dialog.querySelectorAll('.route-line--highlighted')).toHaveLength(1);
  });

  it('shows no zoom in print mode', () => {
    renderSectorView({ printMode: true });

    expect(screen.queryByRole('button', { name: 'Zoom topo 1' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('img', { name: 'Topo 1' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('SectorView video beta chip', () => {
  it('links to the videos from the first chip in the route tags, in place of the stored tag', () => {
    renderSectorView({ sector: sectorWithVideo });

    const tags = routeItem('Classic').querySelector('.route-tags') as HTMLElement;
    const chip = within(tags).getByRole('link', { name: 'Video beta' });
    expect(chip).toHaveAttribute('href', '/beta-videos/main%20wall/classic');
    expect(chip).toHaveAttribute('title', 'Watch beta videos');
    expect(Array.from(tags.querySelectorAll('.tag-chip'), (el) => el.textContent)).toEqual([
      'Video beta',
      'Crimpers',
    ]);
    expect(within(routeItem('Arete')).queryByRole('link', { name: 'Video beta' })).not.toBeInTheDocument();
  });

  it('opens the videos without highlighting the route', () => {
    renderSectorView({ sector: sectorWithVideo });

    fireEvent.click(screen.getByRole('link', { name: 'Video beta' }));

    expect(routeItem('Classic')).not.toHaveClass('highlighted');
  });

  it('shows the chip among the tags on the route page, not in the title', () => {
    renderSectorView({ sector: sectorWithVideo, route: classicWithVideo });

    const chip = screen.getByRole('link', { name: 'Video beta' });
    expect(chip.closest('.route-info .route-tags')).not.toBeNull();
    expect(within(screen.getByRole('heading', { level: 2 })).queryByRole('link')).not.toBeInTheDocument();
  });

  it('keeps the stored tag as a plain chip in print mode', () => {
    renderSectorView({ sector: sectorWithVideo, printMode: true });

    expect(screen.queryByRole('link', { name: 'Video beta' })).not.toBeInTheDocument();
    expect(within(routeItem('Classic')).getByText('Video beta')).toHaveClass('tag-chip');
  });
});
