import { describe, expect, it } from 'vitest';
import { routesOnTopo } from './topoRoutes';

const line = [
  { x: 0.5, y: 0.9 },
  { x: 0.5, y: 0.1 },
];

describe('routesOnTopo', () => {
  it('lists the routes drawn on one topo by their order there', () => {
    const routes = [
      { name: 'A', images: [{ imageFile: 'wall.jpg', routeIndex: 1 }] },
      { name: 'B', images: [{ imageFile: 'other.jpg', routeIndex: 0 }] },
      { name: 'C', images: [{ imageFile: 'other.jpg', routeIndex: 1 }, { imageFile: 'wall.jpg', routeIndex: 0, line }] },
    ];

    expect(routesOnTopo(routes, 'wall.jpg')).toEqual([
      { route: routes[2], sourceIndex: 2, routeIndex: 0, line },
      { route: routes[0], sourceIndex: 0, routeIndex: 1, line: undefined },
    ]);
  });

  it('keeps the routes in their given order when two share a place', () => {
    const routes = [
      { name: 'A', images: [{ imageFile: 'wall.jpg', routeIndex: 0 }] },
      { name: 'B', images: [{ imageFile: 'wall.jpg', routeIndex: 0 }] },
    ];

    expect(routesOnTopo(routes, 'wall.jpg').map(({ sourceIndex }) => sourceIndex)).toEqual([0, 1]);
  });
});
