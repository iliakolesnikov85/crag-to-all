import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { routesOnTopo } from '@crag-to-all/shared-crag';
import { CragContext, type CragContextType } from '../../context/CragContext';
import { loadImage } from '../../test/helpers';
import type { Route } from '../../types';
import TopoBlock from './TopoBlock';

const CRAG_ID = 'test-crag';
const WALL = 'wall.jpg';
const WALL_URL = 'https://storage.test/wall.jpg';

const cragValue: CragContextType = {
  crag: { id: CRAG_ID, cragName: 'Test Crag', published: true },
  getUrl: (url: string) => `/${CRAG_ID}${url}`,
};

const routes = [makeRoute('Classic', 0, 0.3), makeRoute('Arete', 1, 0.6)];

const classicWithVideo: Route = {
  ...routes[0],
  tags: ['Video beta', 'Crimpers'],
  videos: [{ url: 'https://www.youtube.com/embed/abc', addedBy: 'Ada' }],
};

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

function renderTopoBlock(sectorRoutes: Route[] = routes) {
  return render(
    <MemoryRouter>
      <CragContext.Provider value={cragValue}>
        <TopoBlock
          sectorName="Main Wall"
          src={WALL_URL}
          number={1}
          count={1}
          routes={routesOnTopo(sectorRoutes, WALL)}
        />
      </CragContext.Provider>
    </MemoryRouter>,
  );
}

function routeItem(name: string): HTMLElement {
  return screen.getByText(name).closest('li') as HTMLElement;
}

describe('TopoBlock zoom', () => {
  it('opens the topo with its lines from the zoom button', () => {
    renderTopoBlock();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom topo 1' }));

    const dialog = screen.getByRole('dialog', { name: 'Topo 1 of 1' });
    const topo = within(dialog).getByRole('img', { name: 'Topo 1' });
    expect(topo).toHaveAttribute('src', WALL_URL);
    expect(dialog.querySelectorAll('.route-line')).toHaveLength(2);

    // Zoom starts once the photo's size is known.
    expect(within(dialog).queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument();
    loadImage(topo, 1600, 1200);
    expect(within(dialog).getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
  });

  it('links to the topo photo in a new tab', () => {
    renderTopoBlock();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom topo 1' }));

    const link = within(screen.getByRole('dialog')).getByRole('link', { name: 'Open original' });
    expect(link).toHaveAttribute('href', WALL_URL);
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('opens the topo when the photo is clicked, and closes it', () => {
    renderTopoBlock();

    fireEvent.click(screen.getByRole('img', { name: 'Topo 1' }));
    const dialog = screen.getByRole('dialog', { name: 'Topo 1 of 1' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('highlights a route in the list when its number is clicked in the viewer', () => {
    renderTopoBlock();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom topo 1' }));
    const dialog = screen.getByRole('dialog', { name: 'Topo 1 of 1' });

    fireEvent.click(within(dialog).getByText('2'));

    expect(routeItem('Arete')).toHaveClass('highlighted');
    expect(dialog.querySelectorAll('.route-line--highlighted')).toHaveLength(1);
  });
});

describe('TopoBlock route list', () => {
  it('links each route to its page within the crag', () => {
    renderTopoBlock();

    expect(screen.getByRole('link', { name: 'Arete' })).toHaveAttribute('href', '/test-crag/sector/main%20wall/arete');
  });

  it('links to the videos from the first chip in the route tags, in place of the stored tag', () => {
    renderTopoBlock([classicWithVideo, routes[1]]);

    const tags = routeItem('Classic').querySelector('.route-tags') as HTMLElement;
    const chip = within(tags).getByRole('link', { name: 'Video beta' });
    expect(chip).toHaveAttribute('href', '/test-crag/beta-videos/main%20wall/classic');
    expect(chip).toHaveAttribute('title', 'Watch beta videos');
    expect(Array.from(tags.querySelectorAll('.tag-chip'), (el) => el.textContent)).toEqual([
      'Video beta',
      'Crimpers',
    ]);
    expect(within(routeItem('Arete')).queryByRole('link', { name: 'Video beta' })).not.toBeInTheDocument();
  });

  it('opens the videos without highlighting the route', () => {
    renderTopoBlock([classicWithVideo, routes[1]]);

    fireEvent.click(screen.getByRole('link', { name: 'Video beta' }));

    expect(routeItem('Classic')).not.toHaveClass('highlighted');
  });
});
