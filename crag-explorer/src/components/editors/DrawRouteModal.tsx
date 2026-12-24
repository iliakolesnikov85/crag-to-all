import React, { useState } from 'react';
import { pointsToBezierPath, type LinePoint } from '@crag-to-all/shared-crag';
import type { Route } from '../../types';
import { confirm } from '../../context/ConfirmContext';
import { imageAspectRatio } from '../../utils/media/imageAspectRatio';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import ZoomPanViewport from '../zoom/ZoomPanViewport';
import './DrawRouteModal.scss';

const LEAVE_CONFIRM = 'Leave this drawing? Your unsaved line will be lost.';

interface DrawRouteModalProps {
  open: boolean;
  route: Route;
  /** The sector's routes. Those already on this topo show as faded lines to draw by. */
  sectorRoutes: readonly Route[];
  imageFile: string;
  imageUrl: string;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (line: LinePoint[]) => void;
}

function storedLine(route: Route, imageFile: string): LinePoint[] | undefined {
  const line = route.images.find((image) => image.imageFile === imageFile)?.line;
  if (!line || line.length < 2) return undefined;
  return line;
}

function otherRouteLines(
  routes: readonly Route[],
  drawnRouteId: string,
  imageFile: string,
): LinePoint[][] {
  return routes.flatMap((route) => {
    const line = route.id === drawnRouteId ? undefined : storedLine(route, imageFile);
    return line ? [line] : [];
  });
}

function linePointFromClient(
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  clientX: number,
  clientY: number,
): LinePoint | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x, y };
}

function DrawRouteModal({
  open,
  route,
  sectorRoutes,
  imageFile,
  imageUrl,
  saving,
  error,
  onClose,
  onSave,
}: DrawRouteModalProps) {
  const [points, setPoints] = useState<LinePoint[]>([]);
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);
  const previous = storedLine(route, imageFile);
  const previousPath = previous ? pointsToBezierPath(previous) : '';
  const otherLines = otherRouteLines(sectorRoutes, route.id, imageFile);
  const draftPath = pointsToBezierPath(points);
  const lastPoint = points[points.length - 1];

  const requestClose = () => {
    if (saving) return;
    if (points.length === 0) {
      onClose();
      return;
    }
    void confirm({
      title: 'Leave this drawing?',
      message: LEAVE_CONFIRM,
      confirmLabel: 'Leave',
      destructive: true,
    }).then((leave) => {
      if (leave) onClose();
    });
  };

  const addPoint = (event: React.MouseEvent<HTMLDivElement>) => {
    if (saving) return;
    const point = linePointFromClient(
      event.currentTarget.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (!point) return;
    setPoints((current) => [...current, point]);
  };

  const undo = () => {
    setPoints((current) => current.slice(0, -1));
  };

  const save = () => {
    if (saving || points.length < 2) return;
    onSave(points.map((point) => ({ x: point.x, y: point.y })));
  };

  return (
    <Modal
      open={open}
      wide
      title={`Draw "${route.name}" on the topo`}
      flush
      closeOnBackdrop={false}
      onClose={requestClose}
      footer={
        <div className="draw-route-footer">
          <Button
            type="button"
            variant="secondary"
            onClick={undo}
            disabled={saving || points.length === 0}
          >
            Undo
          </Button>
          <div className="draw-route-footer__actions">
            <Button type="button" variant="secondary" onClick={requestClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={save} disabled={saving || points.length < 2}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </div>
        </div>
      }
    >
      {error ? (
        <p className="draw-route-error" role="alert">
          {error}
        </p>
      ) : null}
      {/* A double click would add two points, so it does not zoom here. */}
      <ZoomPanViewport aspectRatio={aspectRatio} doubleClickZoom={false}>
        <div className="draw-route-stage" onClick={addPoint}>
          <img
            className="draw-route-image"
            src={imageUrl}
            alt=""
            draggable={false}
            onLoad={(event) => {
              const ratio = imageAspectRatio(event.currentTarget);
              if (ratio !== null) setAspectRatio(ratio);
            }}
          />
          <svg
            className="draw-route-overlay"
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {otherLines.map((line, index) => (
              <path
                key={`other-${index}`}
                className="draw-route-line draw-route-line--other"
                d={pointsToBezierPath(line)}
              />
            ))}
            {previousPath ? (
              <path className="draw-route-line draw-route-line--previous" d={previousPath} />
            ) : null}
            {draftPath ? (
              <path className="draw-route-line draw-route-line--draft" d={draftPath} />
            ) : null}
          </svg>
          {lastPoint ? (
            <span
              className="draw-route-point"
              style={{ left: `${lastPoint.x * 100}%`, top: `${lastPoint.y * 100}%` }}
            />
          ) : null}
        </div>
      </ZoomPanViewport>
    </Modal>
  );
}

export default DrawRouteModal;
