import type { LinePoint, RouteImage } from '../model/types';

/** A route drawn on one topo image, with its place there. */
export interface TopoRoute<R> {
  route: R;
  /** Index into the routes passed to `routesOnTopo`. */
  sourceIndex: number;
  /** Display order on the topo. */
  routeIndex: number;
  line?: LinePoint[];
}

/** Routes drawn on one topo image, in their order there. Ties keep the order of `routes`. */
export function routesOnTopo<R extends { images: readonly RouteImage[] }>(
  routes: readonly R[],
  imageFile: string,
): TopoRoute<R>[] {
  return routes
    .flatMap((route, sourceIndex) => {
      const ref = route.images.find((image) => image.imageFile === imageFile);
      return ref ? [{ route, sourceIndex, routeIndex: ref.routeIndex, line: ref.line }] : [];
    })
    .sort((a, b) => a.routeIndex - b.routeIndex || a.sourceIndex - b.sourceIndex);
}
