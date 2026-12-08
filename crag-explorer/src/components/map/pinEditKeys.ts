import type React from 'react';

/** Blur would commit the draft and re-render before click, so the button can move
 * out from under the pointer. Keeping focus lets Apply and Cancel receive the click. */
export function keepPinEditFocus(event: React.MouseEvent<HTMLElement>): void {
  event.preventDefault();
}

export function onPinEditKeyDown(
  event: React.KeyboardEvent<HTMLElement>,
  actions: { apply(): void; cancel(): void },
  blockApply = false,
): void {
  // Esc must cancel the edit without also leaving map fullscreen.
  event.stopPropagation();
  if (event.key === 'Enter') {
    if (event.target instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    if (!blockApply) actions.apply();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    actions.cancel();
  }
}
