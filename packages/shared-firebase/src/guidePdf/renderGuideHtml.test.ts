import { describe, expect, it } from 'vitest';
import type { CragGuide, GuideRoute, GuideSector } from './guideData';
import type { GuideImages } from './guideImages';
import { renderGuideHtml } from './renderGuideHtml';

const IMAGES: GuideImages = {
  cover: 'data:image/jpeg;base64,COVER',
  topos: new Map([
    ['topo-a.jpg', 'data:image/jpeg;base64,TOPOA'],
    ['topo-b.jpg', 'data:image/jpeg;base64,TOPOB'],
  ]),
};

function route(overrides: Partial<GuideRoute> = {}): GuideRoute {
  return { name: 'Route', grade: '', description: '', tags: [], images: [], ...overrides };
}

function sector(overrides: Partial<GuideSector> = {}): GuideSector {
  return { name: 'Sector', geo: null, topos: [], routes: [], ...overrides };
}

function render(sectors: GuideSector[]): string {
  const guide: CragGuide = { cragId: 'roshka', name: 'Roshka', sectors };
  return renderGuideHtml(guide, IMAGES);
}

describe('renderGuideHtml', () => {
  it('writes a whole document with the styles inline', () => {
    const html = render([]);

    expect(html.startsWith('<!DOCTYPE html><html lang="en">')).toBe(true);
    expect(html).toContain('<title>Roshka guide</title>');
    expect(html).toContain('@page { size: A4;');
    expect(html).toContain('src="data:image/jpeg;base64,COVER"');
    expect(html).toContain('0 sectors · 0 routes');
  });

  it('links each sector in the contents to its section', () => {
    const html = render([sector({ name: 'Grand roof' }), sector({ name: 'Corn' })]);

    expect(html).toContain('<a href="#sector-1">Grand roof</a>');
    expect(html).toContain('<a href="#sector-2">Corn</a>');
    expect(html).toContain('<section class="guide-sector" id="sector-2"><h2>Corn</h2>');
  });

  it('numbers the routes of a topo in their topo order, at the lowest point of each line', () => {
    const html = render([
      sector({
        topos: ['topo-a.jpg'],
        routes: [
          route({
            name: 'Second',
            images: [{ imageFile: 'topo-a.jpg', routeIndex: 1, line: [{ x: 0.5, y: 0.2 }, { x: 0.6, y: 0.7 }] }],
          }),
          route({
            name: 'First',
            images: [{ imageFile: 'topo-a.jpg', routeIndex: 0, line: [{ x: 0.3, y: 0.9 }, { x: 0.2, y: 0.1 }] }],
          }),
        ],
      }),
    ]);

    expect(html.indexOf('First')).toBeLessThan(html.indexOf('Second'));
    expect(html).toContain('<span class="guide-topo__number" style="left:30%;top:90%">1</span>');
    expect(html).toContain('<span class="guide-topo__number" style="left:60%;top:70%">2</span>');
    expect(html.match(/<path /g)).toHaveLength(2);
    expect(html).toContain('src="data:image/jpeg;base64,TOPOA"');
  });

  it('draws no line for a route with fewer than two points', () => {
    const html = render([
      sector({
        topos: ['topo-a.jpg'],
        routes: [route({ images: [{ imageFile: 'topo-a.jpg', routeIndex: 0, line: [{ x: 0.5, y: 0.5 }] }] })],
      }),
    ]);

    expect(html).not.toContain('<svg');
    expect(html).toContain('<span class="guide-topo__number" style="left:50%;top:50%">1</span>');
  });

  it('lists routes that are on no topo of the sector', () => {
    const html = render([
      sector({
        topos: ['topo-a.jpg'],
        routes: [
          route({ name: 'On topo', images: [{ imageFile: 'topo-a.jpg', routeIndex: 0 }] }),
          route({ name: 'Loose', images: [{ imageFile: 'deleted.jpg', routeIndex: 0 }] }),
        ],
      }),
    ]);

    const unplaced = html.slice(html.indexOf('Routes without a topo'));
    expect(unplaced).toContain('Loose');
    expect(unplaced).not.toContain('On topo');
  });

  it('prints sector details with text labels', () => {
    const html = render([sector({ geo: { lat: 42.5, lon: 44.7 }, season: 'Summer', timeInSun: 'Morning' })]);

    expect(html).toContain('<dt>Coordinates</dt><dd>42.5, 44.7</dd>');
    expect(html).toContain('<dt>Season</dt><dd>Summer</dd>');
    expect(html).toContain('<dt>Sun</dt><dd>Morning</dd>');
    expect(html).not.toContain('<dt>Altitude</dt>');
  });

  it('prints grade, rating as stars, height, description and tags', () => {
    const html = render([
      sector({
        topos: ['topo-a.jpg'],
        routes: [
          route({
            name: 'Dragon',
            grade: '6a',
            rating: 2.2,
            height: 25,
            description: 'Steep start.',
            tags: ['Crimps'],
            images: [{ imageFile: 'topo-a.jpg', routeIndex: 0 }],
          }),
        ],
      }),
    ]);

    expect(html).toContain('<span class="guide-route__grade">6a</span>');
    expect(html).toContain('<span class="guide-route__rating">★★☆</span>');
    expect(html).toContain('<span class="guide-route__height">25 m</span>');
    expect(html).toContain('<p class="guide-route__desc">Steep start.</p>');
    expect(html).toContain('<span class="guide-tag">Crimps</span>');
  });

  it('has no scripts or event handlers', () => {
    const html = render([
      sector({ topos: ['topo-a.jpg'], routes: [route({ images: [{ imageFile: 'topo-a.jpg', routeIndex: 0 }] })] }),
    ]);

    expect(html).not.toMatch(/<script|\son[a-z]+=/i);
  });
});
