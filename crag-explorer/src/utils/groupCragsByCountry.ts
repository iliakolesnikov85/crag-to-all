import { countryByCode } from '@crag-to-all/shared-crag';
import type { Crag } from '../types';
import { countryFlagUrl } from './countryFlags';

/** Last label of a hostname, such as "ge" from "roshkaclimb.ge". */
function hostnameTld(hostname: string): string {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.includes(':')) return '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return '';
  const labels = host.split('.').filter(Boolean);
  if (labels.length < 2) return '';
  return labels[labels.length - 1];
}

export interface CountryGroup {
  key: string;
  name: string;
  flagUrl?: string;
  matchesSite: boolean;
  known: boolean;
  crags: Crag[];
}

/**
 * Crags grouped by country: the country whose domain matches the site first,
 * then known countries by name, then "Other".
 */
export function groupCragsByCountry(crags: readonly Crag[], hostname: string): CountryGroup[] {
  const tld = hostnameTld(hostname);
  const groups = new Map<string, CountryGroup>();

  for (const crag of crags) {
    const country = crag.country ? countryByCode(crag.country) : undefined;
    const key = country?.code ?? '';
    let group = groups.get(key);
    if (!group) {
      group = {
        key: country?.code ?? 'other',
        name: country?.name ?? 'Other',
        flagUrl: country ? countryFlagUrl(country.code) : undefined,
        matchesSite: country != null && country.tld.toLowerCase() === tld,
        known: country != null,
        crags: [],
      };
      groups.set(key, group);
    }
    group.crags.push(crag);
  }

  return [...groups.values()].sort((a, b) => {
    if (a.matchesSite !== b.matchesSite) return a.matchesSite ? -1 : 1;
    if (a.known !== b.known) return a.known ? -1 : 1;
    return a.name.localeCompare(b.name, 'en');
  });
}
