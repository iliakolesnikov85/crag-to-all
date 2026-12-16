import { renderToStaticMarkup } from 'react-dom/server';
import type { CragGuide } from './guideData';
import type { GuideImages } from './guideImages';
import { GuideDocument } from './views/GuideDocument';

/** The guide as a self-contained HTML document: styles and photos are inline. */
export function renderGuideHtml(guide: CragGuide, images: GuideImages): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(<GuideDocument guide={guide} images={images} />)}`;
}
