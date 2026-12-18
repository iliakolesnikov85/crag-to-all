import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import GalleryPhoto from './GalleryPhoto';

describe('GalleryPhoto', () => {
  it('names the placeholder after the photo when every source fails', () => {
    render(<GalleryPhoto sources={['thumb.webp']} alt="Main Wall" />);

    fireEvent.error(screen.getByRole('img', { name: 'Main Wall' }));

    expect(screen.getByRole('img', { name: 'Main Wall: Photo could not be loaded' })).toBeInTheDocument();
  });

  it('names the placeholder of a decorative photo by its text alone', () => {
    const { container } = render(<GalleryPhoto sources={['thumb.webp']} alt="" />);

    fireEvent.error(container.querySelector('img')!);

    expect(screen.getByRole('img', { name: 'Photo could not be loaded' })).toBeInTheDocument();
  });
});
