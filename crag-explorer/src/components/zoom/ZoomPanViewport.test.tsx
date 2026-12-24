import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ZoomPanViewport from './ZoomPanViewport';

function renderViewport(aspectRatio: number | null, doubleClickZoom?: boolean) {
  return render(
    <ZoomPanViewport aspectRatio={aspectRatio} doubleClickZoom={doubleClickZoom}>
      <img alt="Main wall" src="wall.webp" />
    </ZoomPanViewport>,
  );
}

/** Longer than the library's 200 ms double-click zoom animation. */
function waitPastZoomAnimation(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 300));
}

describe('ZoomPanViewport', () => {
  it('shows the picture without zoom controls until it has a size', () => {
    const { container } = renderViewport(null);

    expect(screen.getByRole('img', { name: 'Main wall' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument();
    expect(container.querySelector('.zoom-pan__figure')).not.toHaveClass('zoom-pan__figure--sized');
  });

  it('sizes the figure from the aspect ratio and starts fitted', () => {
    const { container } = renderViewport(1.5);

    const figure = container.querySelector<HTMLElement>('.zoom-pan__figure');
    expect(figure).toHaveClass('zoom-pan__figure--sized');
    expect(figure?.style.getPropertyValue('--zoom-ratio')).toBe('1.5');
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Fit to screen' })).toBeDisabled();
  });

  it('zooms in with the button, then fits again', async () => {
    const { container } = renderViewport(1.5);

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Zoom out' })).toBeEnabled());
    const figure = container.querySelector<HTMLElement>('.zoom-pan__figure');
    expect(Number(figure?.style.getPropertyValue('--zoom-scale'))).toBeGreaterThan(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fit to screen' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Fit to screen' })).toBeDisabled();
  });

  it('zooms in on a double click by default', async () => {
    renderViewport(1.5);

    fireEvent.dblClick(screen.getByRole('img', { name: 'Main wall' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Zoom out' })).toBeEnabled());
  });

  it('ignores a double click when double-click zoom is off', async () => {
    renderViewport(1.5, false);

    fireEvent.dblClick(screen.getByRole('img', { name: 'Main wall' }));
    await waitPastZoomAnimation();

    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
  });
});
