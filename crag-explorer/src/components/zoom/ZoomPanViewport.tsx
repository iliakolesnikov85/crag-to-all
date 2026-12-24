import React, { useEffect, useRef } from 'react';
import { MdFitScreen, MdZoomIn, MdZoomOut } from 'react-icons/md';
import {
  TransformComponent,
  TransformWrapper,
  useControls,
  useTransformComponent,
  type ReactZoomPanPinchContentRef,
  type ReactZoomPanPinchContextState,
  type ReactZoomPanPinchRef,
} from 'react-zoom-pan-pinch';
import Button from '../ui/Button';
import './ZoomPanViewport.scss';

/** Scale 1 fits the whole picture in the viewport. */
const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
/** The library adds steps to the scale: zoom in from 1 lands on 2. */
const BUTTON_STEP = 1;
const DOUBLE_CLICK_STEP = 1.5;
/** Rounding can stop a scale just short of a limit. */
const SCALE_TOLERANCE = 0.01;

type ZoomLimit = 'min' | 'max' | 'between';

interface ZoomPanViewportProps {
  /** Width over height of the picture, known once it loads. Zoom stays off until then. */
  aspectRatio: number | null;
  /** Off where a click on the picture does something, such as adding a point. Default on. */
  doubleClickZoom?: boolean;
  children: React.ReactNode;
}

/** Returns a string, so the controls re-render only when a limit is reached or left. */
function zoomLimit({ state }: ReactZoomPanPinchContextState): ZoomLimit {
  if (state.scale <= MIN_ZOOM + SCALE_TOLERANCE) return 'min';
  if (state.scale >= MAX_ZOOM - SCALE_TOLERANCE) return 'max';
  return 'between';
}

function ZoomControls() {
  const { zoomIn, zoomOut, centerView } = useControls();
  const limit = useTransformComponent(zoomLimit);
  return (
    <div className="zoom-pan__controls">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        iconOnly
        aria-label="Zoom out"
        disabled={limit === 'min'}
        onClick={() => void zoomOut(BUTTON_STEP)}
      >
        <MdZoomOut aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        iconOnly
        aria-label="Zoom in"
        disabled={limit === 'max'}
        onClick={() => void zoomIn(BUTTON_STEP)}
      >
        <MdZoomIn aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        iconOnly
        aria-label="Fit to screen"
        disabled={limit === 'min'}
        onClick={() => void centerView(MIN_ZOOM)}
      >
        <MdFitScreen aria-hidden="true" />
      </Button>
    </div>
  );
}

/**
 * Wheel, pinch, drag and, unless turned off, double-click zoom for one picture.
 * The children fill a box with the picture's aspect ratio, fitted to the
 * viewport. `--zoom-scale` on that box lets children keep lines and labels the
 * same size on screen. The click that ends a mouse drag is swallowed, so a pan
 * never counts as a click on the content.
 */
function ZoomPanViewport({ aspectRatio, doubleClickZoom = true, children }: ZoomPanViewportProps) {
  const controlsRef = useRef<ReactZoomPanPinchContentRef>(null);
  const figureRef = useRef<HTMLDivElement>(null);
  const sized = aspectRatio !== null;

  useEffect(() => {
    // The figure was resized from its loading size, so fit and center it again.
    if (sized) void controlsRef.current?.centerView(MIN_ZOOM, 0);
  }, [sized, aspectRatio]);

  // Written straight to the element: a re-render on every gesture frame is not needed.
  const handleTransform = (_ref: ReactZoomPanPinchRef, { scale }: { scale: number }) => {
    figureRef.current?.style.setProperty('--zoom-scale', String(scale));
  };

  const figureStyle = sized ? ({ '--zoom-ratio': aspectRatio } as React.CSSProperties) : undefined;

  return (
    <div className={`zoom-pan${sized ? ' zoom-pan--sized' : ''}`}>
      <TransformWrapper
        ref={controlsRef}
        disabled={!sized}
        minScale={MIN_ZOOM}
        maxScale={MAX_ZOOM}
        initialScale={MIN_ZOOM}
        centerOnInit
        centerZoomedOut
        limitToBounds
        doubleClick={{ disabled: !doubleClickZoom, mode: 'toggle', step: DOUBLE_CLICK_STEP }}
        onTransform={handleTransform}
      >
        {sized ? <ZoomControls /> : null}
        <TransformComponent wrapperClass="zoom-pan__wrapper" contentClass="zoom-pan__content">
          <div
            ref={figureRef}
            className={`zoom-pan__figure${sized ? ' zoom-pan__figure--sized' : ''}`}
            style={figureStyle}
          >
            {children}
          </div>
        </TransformComponent>
      </TransformWrapper>
    </div>
  );
}

export default ZoomPanViewport;
