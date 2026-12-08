import type * as L from 'leaflet';

const SELECTED_CLASS = 'custom-marker--selected';
const EDITING_CLASS = 'custom-marker--editing';

export interface PinState {
  /** The pin's card is open. Shows the ring. */
  selected: boolean;
  /** The pin is being edited. Shows the move arrows and allows dragging. */
  edited: boolean;
}

/**
 * Selection ring, edit arrows, and dragging for a sector pin or map marker.
 * setIcon resets the element's classes, so call this after it.
 */
export function syncPinState(marker: L.Marker, state: PinState): void {
  const element = marker.getElement();
  element?.classList.toggle(SELECTED_CLASS, state.selected);
  element?.classList.toggle(EDITING_CLASS, state.edited);
  if (state.edited) marker.dragging?.enable();
  else marker.dragging?.disable();
}
