import type { Item } from '@mediamax/shared';
import { isExplicit } from '../utils/explicit';
import { t as tr } from '../i18n';

/** The "E" (explicit lyrics) badge after a track or album title; nothing for clean or unrated music. */
export function ExplicitBadge({ item, className = '' }: { item: Pick<Item, 'music'> | null | undefined; className?: string }) {
  if (!isExplicit(item)) return null;
  return <abbr className={`explicit-badge ${className}`} title={tr('music.explicit')} aria-label={tr('music.explicit')}>E</abbr>;
}
