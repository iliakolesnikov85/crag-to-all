import { MANAGED_HEAD_SELECTOR, renderHeadTags, type PageHeadTags } from '@crag-to-all/shared-crag';
import { fireEvent, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { vi } from 'vitest';
import { createAppQueryClient } from '../api/queryClient';
import { ConfirmProvider } from '../context/ConfirmContext';

interface PatchedHeadValues {
  title: string;
  description: string;
  keywords?: PageHeadTags['keywords'];
  jsonLd?: PageHeadTags['jsonLd'];
}

export function withQueryClient(children: ReactNode, client: QueryClient = createAppQueryClient()): ReactNode {
  return createElement(
    QueryClientProvider,
    { client },
    createElement(ConfirmProvider, null, children),
  );
}

/** Makes the page as narrow as a phone. Returns a cleanup that restores the width. */
export function mockMobileLayout(): () => void {
  const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query === '(max-width: 768px)',
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
  return () => matchMedia.mockRestore();
}

export function chooseConfirm(title: string, action: string): void {
  const dialog = screen.getByRole('dialog', { name: title });
  fireEvent.click(within(dialog).getByRole('button', { name: action }));
}

export function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function okResponse(body: BodyInit = '', init: ResponseInit = {}): Response {
  return new Response(body, { status: 200, ...init });
}

/** jsdom loads no images, so give this one a size and fire its load event. */
export function loadImage(image: HTMLElement, naturalWidth: number, naturalHeight: number): void {
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: naturalWidth });
  Object.defineProperty(image, 'naturalHeight', { configurable: true, value: naturalHeight });
  fireEvent.load(image);
}

/**
 * Makes the head look like the live index.html: the tags the deploy script
 * writes, built by the same renderer, and no canonical link or app noindex
 * tag. Tags an earlier test left behind go first. Returns a cleanup that
 * restores the head.
 */
export function insertPatchedHead({
  title,
  description,
  keywords = [],
  jsonLd = [],
}: PatchedHeadValues): () => void {
  const originalHead = document.head.innerHTML;
  const originalTitle = document.title;
  const leftOver = `${MANAGED_HEAD_SELECTOR}, link[rel="canonical"], meta[name="robots"][data-page-noindex]`;
  for (const element of document.head.querySelectorAll(leftOver)) {
    element.remove();
  }
  const tags = renderHeadTags({
    title,
    description,
    image: 'http://localhost/header-bg.png',
    keywords,
    jsonLd,
  });
  document.head.insertAdjacentHTML('beforeend', tags.join(' '));
  document.title = title;
  return () => {
    document.head.innerHTML = originalHead;
    document.title = originalTitle;
  };
}

export function headContent(selector: string): string | null | undefined {
  return document.head.querySelector(selector)?.getAttribute('content');
}

/** The head tags the app and the patch script both write, as markup, in head order. */
export function managedHeadTags(): string[] {
  return [...document.head.querySelectorAll(MANAGED_HEAD_SELECTOR)].map((element) => element.outerHTML);
}

export function setNavigatorOnLine(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value,
  });
}
