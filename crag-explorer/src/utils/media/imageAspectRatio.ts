/** Width over height of a loaded image, or null when it has no size (a broken or SVG source). */
export function imageAspectRatio(image: HTMLImageElement): number | null {
  const { naturalWidth, naturalHeight } = image;
  if (!(naturalWidth > 0) || !(naturalHeight > 0)) return null;
  return naturalWidth / naturalHeight;
}
