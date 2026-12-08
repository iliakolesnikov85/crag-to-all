/** Moves one image a step earlier or later. Works for topos and gallery photos. */
function moveTopoImage<T>(
  images: readonly T[],
  index: number,
  direction: -1 | 1,
): T[] | null {
  const target = index + direction;
  if (index < 0 || index >= images.length || target < 0 || target >= images.length) return null;
  const next = images.slice();
  const [image] = next.splice(index, 1);
  next.splice(target, 0, image);
  return next;
}

/** Drops one image. Works for topos and gallery photos. */
function removeTopoImage<T>(images: readonly T[], index: number): T[] | null {
  if (index < 0 || index >= images.length) return null;
  return images.filter((_, imageIndex) => imageIndex !== index);
}

export { moveTopoImage, removeTopoImage };
