import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { setAuthAccount, type AuthAccount } from '../../auth/session';
import { CragContext } from '../../context/CragContext';
import type { Crag } from '../../types';
import Navigation from './Navigation';

const explorerCrag: Crag = {
  id: 'roshka',
  cragName: 'Roshka',
  source: 'explorer',
  published: true,
};

function renderNav(crag: Crag = explorerCrag): void {
  render(
    <MemoryRouter initialEntries={[`/${crag.id}/routes`]}>
      <CragContext.Provider
        value={{
          crag,
          getUrl: (url) => `/${crag.id}${url}`,
        }}
      >
        <Navigation />
      </CragContext.Provider>
    </MemoryRouter>,
  );
}

function signIn(account: Pick<AuthAccount, 'uid' | 'superadmin' | 'roles'>): void {
  setAuthAccount({
    email: `${account.uid}@example.com`,
    emailVerified: true,
    getIdToken: async () => 'token',
    ...account,
  });
}

afterEach(() => {
  setAuthAccount(null);
});

describe('Navigation', () => {
  it('hides the Authors tab from a visitor', () => {
    renderNav();

    expect(screen.queryByRole('link', { name: 'Authors' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Team' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Routes' }).length).toBeGreaterThan(0);
  });

  it('links the Photos tab to the crag gallery for everyone', () => {
    renderNav();

    const links = screen.getAllByRole('link', { name: 'Photos' });
    expect(links.length).toBeGreaterThan(0);
    expect(links[0]).toHaveAttribute('href', '/roshka/photos');
  });

  it('shows the Authors tab for an admin of this crag', () => {
    signIn({ uid: 'admin-user', superadmin: false, roles: { roshka: 'admin' } });
    renderNav();

    const links = screen.getAllByRole('link', { name: 'Authors' });
    expect(links.length).toBeGreaterThan(0);
    expect(links[0]).toHaveAttribute('href', '/roshka/authors');
  });

  describe('on an extracted crag', () => {
    const extractedCrag: Crag = {
      id: 'shulaveri',
      cragName: 'Shulaveri',
      source: 'external',
      published: true,
    };

    it('shows the Authors tab for an owner', () => {
      signIn({ uid: 'owner-user', superadmin: false, roles: { shulaveri: 'owner' } });
      renderNav(extractedCrag);

      const links = screen.getAllByRole('link', { name: 'Authors' });
      expect(links[0]).toHaveAttribute('href', '/shulaveri/authors');
    });

    it('hides the Authors tab from a visitor', () => {
      renderNav(extractedCrag);

      expect(screen.queryByRole('link', { name: 'Authors' })).not.toBeInTheDocument();
    });
  });
});
