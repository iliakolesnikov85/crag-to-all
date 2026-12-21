import { findTitleImage, type LatLng, type RouteImage } from '@crag-to-all/shared-crag';
import type { Db } from 'mongodb';
import type { CragDocument, SectorDocument, StoredRoute } from '../mongo/documents';

function compareSectorsByName(a: SectorDocument, b: SectorDocument): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true });
}

function toGuideRoute(route: StoredRoute): GuideRoute {
  return {
    name: route.name,
    grade: route.grade ?? '',
    description: route.description ?? '',
    tags: route.tags ?? [],
    rating: route.rating,
    height: route.height,
    images: route.images ?? [],
  };
}

function toGuideSector(doc: SectorDocument): GuideSector {
  return {
    name: doc.name,
    geo: doc.geo ?? null,
    season: doc.season,
    approachTime: doc.approachTime,
    altitude: doc.altitude,
    orientation: doc.orientation,
    timeInSun: doc.timeInSun,
    topos: (doc.images ?? []).map((image) => image.imageFile),
    routes: (doc.routes ?? []).map(toGuideRoute),
  };
}

/** The route fields a PDF guide prints. */
export interface GuideRoute {
  name: string;
  grade: string;
  description: string;
  tags: string[];
  rating?: number;
  /** Length of the climb, in meters. */
  height?: number;
  images: RouteImage[];
}

/** The sector fields a PDF guide prints. */
export interface GuideSector {
  name: string;
  geo: LatLng | null;
  season?: string;
  approachTime?: string;
  altitude?: string;
  orientation?: string;
  timeInSun?: string;
  /** `imageFile` of each topo photo, in display order. */
  topos: string[];
  routes: GuideRoute[];
}

/**
 * Everything a crag's PDF guide shows. Its content decides whether a stored
 * guide is current, so it holds only what the PDF prints.
 */
export interface CragGuide {
  cragId: string;
  name: string;
  /** `imageFile` of the gallery cover. Absent when the crag has none. */
  coverImageFile?: string;
  /** By name, numbers by value ("Sector 2" before "Sector 10"); the stored `order` is ignored. */
  sectors: GuideSector[];
}

/** The guide of a stored crag, or null when there is no crag with this id. */
export async function loadCragGuide(db: Db, cragId: string): Promise<CragGuide | null> {
  const crag = await db
    .collection<CragDocument>('crags')
    .findOne({ _id: cragId }, { projection: { name: 1, images: 1 } });
  if (!crag) return null;
  const sectors = await db.collection<SectorDocument>('sectors').find({ cragId }).toArray();
  sectors.sort(compareSectorsByName);
  return {
    cragId,
    name: crag.name,
    coverImageFile: findTitleImage(crag.images)?.imageFile,
    sectors: sectors.map(toGuideSector),
  };
}
