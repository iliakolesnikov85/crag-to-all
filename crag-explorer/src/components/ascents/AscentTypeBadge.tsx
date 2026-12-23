import type { AscentType } from '@crag-to-all/shared-crag';
import { ASCENT_TYPE_LABELS } from '../../utils/ascents/ascentDraft';
import './AscentTypeBadge.scss';

/** How a route was climbed, as a coloured pill. */
function AscentTypeBadge({ type }: { type: AscentType }) {
  return <span className={`ascent-type-badge ascent-type-badge--${type}`}>{ASCENT_TYPE_LABELS[type]}</span>;
}

export default AscentTypeBadge;
