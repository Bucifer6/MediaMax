import type { ProfileSettings } from '@mediamax/shared';

interface KidsLimits {
  maxContentRating: string | null;
  hideUnrated: boolean;
  hideExplicit: boolean;
}

/**
 * The limits a profile gets when Kids is turned on: the admin's kids defaults (Admin → Users → Profile settings), or the
 * server's own when they couldn't be read. A rating limit the profile already has stays, and so does a hide switch
 * that is already on.
 */
export function kidsLimits(cur: KidsLimits, s: Pick<ProfileSettings, 'kidsDefaultRating' | 'kidsHideUnrated' | 'kidsHideExplicit'> | null | undefined): KidsLimits {
  return {
    maxContentRating: cur.maxContentRating || s?.kidsDefaultRating || 'PG',
    hideUnrated: cur.hideUnrated || (s ? s.kidsHideUnrated !== false : true),
    hideExplicit: cur.hideExplicit || s?.kidsHideExplicit !== false,
  };
}
