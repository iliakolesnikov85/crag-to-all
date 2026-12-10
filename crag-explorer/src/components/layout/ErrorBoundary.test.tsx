import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ErrorBoundary from './ErrorBoundary';

let broken = true;

const Page: React.FC<{ name: string }> = ({ name }) => {
  if (broken) throw new Error(`${name} is broken`);
  return <p>{name} works</p>;
};

describe('ErrorBoundary', () => {
  beforeEach(() => {
    broken = true;
    // React logs each caught render error to the console.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a message with Try again and Reload in place of a page that threw', () => {
    render(<ErrorBoundary><Page name="Sector" /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('renders the page again on Try again', () => {
    render(<ErrorBoundary><Page name="Sector" /></ErrorBoundary>);
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Sector works')).toBeInTheDocument();
  });

  it('clears the error when resetKey changes, as after navigation', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="/roshka/sectors"><Page name="Sectors" /></ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();

    broken = false;
    rerender(<ErrorBoundary resetKey="/roshka/about"><Page name="About" /></ErrorBoundary>);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('About works')).toBeInTheDocument();
  });

  it('keeps the error while resetKey stays the same', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="/roshka/sectors"><Page name="Sectors" /></ErrorBoundary>,
    );
    broken = false;
    rerender(<ErrorBoundary resetKey="/roshka/sectors"><Page name="Sectors" /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});
