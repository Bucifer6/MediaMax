/**
 * The simple Server settings tabs as SchemaForm specs (fields bound to ServerSettings paths), mirroring the web
 * admin's ServerSettings tabs. Tabs with lists and their own endpoints (webhooks, *arr, notification agents,
 * requests, metadata) have their own components.
 */
import type { ReactNode } from 'react';
import { Linking } from 'react-native';
import type { Library, ServerSettings, User } from '@/api/types';
import { Button } from '@/components/Button';
import type { SectionSpec } from '@/admin/SchemaForm';
import { t as tr } from '@/i18n';

type S = ServerSettings;
export interface SpecContext {
  users: User[];
  libraries: Library[];
}

/** An external page (where to get a key), opened in the browser. */
export function ExtLink({ url, label }: { url: string; label?: string }) {
  return <Button icon="open-outline" label={label ?? url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')} variant="ghost" size="sm" onPress={() => void Linking.openURL(url).catch(() => undefined)} style={{ alignSelf: 'flex-start' }} />;
}

const link = (url: string, label?: string) => ({ type: 'custom' as const, render: () => <ExtLink url={url} label={label} /> });
const steps = (...lines: string[]) => lines.map((l, i) => `${i + 1}. ${l}`).join('\n');

export function generalSpec(): SectionSpec<S>[] {
  return [
    {
      fields: [
        { type: 'text', path: 'serverName', label: tr('admin.branding.serverName') },
        { type: 'text', path: 'publicUrl', label: tr('admin.serverSettings.publicUrl'), hint: tr('admin.serverSettings.usedForLinksRemote'), placeholder: 'https://media.example.com', mono: true, nullable: true, trim: true },
        { type: 'text', path: 'tmdbApiKey', label: tr('admin.serverSettings.tmdbApiKey'), hint: tr('admin.serverSettings.enablesPostersBackdropsCast'), mono: true, nullable: true, trim: true },
        { type: 'text', path: 'metadataLanguage', label: tr('admin.serverSettings.metadataLanguage'), placeholder: 'en-US', trim: true },
      ],
    },
    {
      fields: [
        { type: 'number', path: 'scanIntervalMinutes', label: tr('admin.serverSettings.libraryScanIntervalMin'), rules: { min: 0, integer: true } },
        { type: 'number', path: 'epgRefreshHours', label: tr('admin.serverSettings.epgRefreshHours'), rules: { min: 1, integer: true } },
        { type: 'number', path: 'sessionTimeoutDays', label: tr('admin.serverSettings.sessionTimeoutDays'), rules: { min: 1, integer: true } },
        {
          type: 'select',
          path: 'liveTvSourceMode',
          def: 'failover',
          label: tr('admin.serverSettings.liveTvSourcesWith'),
          hint: tr('admin.serverSettings.eGTwoHdhomeruns'),
          options: [
            { value: 'failover', label: tr('admin.serverSettings.fallbackOneChannelList') },
            { value: 'separate', label: tr('admin.serverSettings.separateListEachSources') },
          ],
        },
      ],
    },
    {
      fields: [
        { type: 'bool', path: 'signInScreen.showUsers', def: true, label: tr('admin.serverSettings.listUsersOnThe'), hint: tr('admin.serverSettings.onlyUsersWithShow') },
        { type: 'bool', path: 'signInScreen.homeNetworkOnly', def: true, label: tr('admin.serverSettings.onlyOnTheHome'), hint: tr('admin.serverSettings.devicesOutsideYourLocal'), disabled: (s) => !(s.signInScreen?.showUsers ?? true) },
        { type: 'bool', path: 'allowPasswordlessProfiles', label: tr('admin.serverSettings.allowPasswordlessProfiles'), hint: tr('admin.serverSettings.profilesWithoutAPassword') },
        { type: 'bool', path: 'blockUnratedForRestricted', label: tr('admin.serverSettings.hideUnratedTitlesFrom'), hint: tr('admin.serverSettings.parentalControlsTitlesWith') },
      ],
    },
  ];
}

export function cinemaSpec(ctx: SpecContext): SectionSpec<S>[] {
  return [
    {
      note: `${tr('admin.serverSettings.beforeAMovieStarts')} “${tr('admin.serverSettings.trailers')}” ${tr('admin.serverSettings.foldersOr')} “-trailer” ${tr('admin.serverSettings.filesThenOneShort')}`,
      fields: [
        { type: 'bool', path: 'cinema.enabled', label: tr('admin.serverSettings.enableCinemaMode') },
        { type: 'number', path: 'cinema.trailers', label: tr('admin.serverSettings.trailersBeforeAMovie'), rules: { min: 0, max: 5, integer: true } },
        {
          type: 'select',
          path: 'cinema.prerollLibraryId',
          label: tr('admin.serverSettings.preRollLibrary'),
          hint: tr('admin.serverSettings.aVideosLibraryOf'),
          options: [{ value: null, label: tr('settings.subtitles.off') }, ...ctx.libraries.filter((l) => l.type === 'videos' || l.type === 'movies').map((l) => ({ value: l.id, label: l.name }))],
        },
        { type: 'bool', path: 'cinema.unwatchedOnly', label: tr('admin.serverSettings.onlyTrailersForMovies') },
      ],
    },
  ];
}

export function segmentsSpec(): SectionSpec<S>[] {
  return [
    {
      note: tr('admin.serverSettings.crowdsourcedIntroRecapAnd'),
      fields: [
        { type: 'bool', path: 'skipSegments.introDb', label: 'IntroDB', hint: tr('admin.serverSettings.moviesAndTvBy') },
        { type: 'bool', path: 'skipSegments.aniSkip', label: 'AniSkip', hint: tr('admin.serverSettings.animeOpeningsAndEndings') },
        { type: 'text', path: 'skipSegments.introDbApiKey', label: tr('admin.serverSettings.introdbApiKey'), hint: `${tr('admin.serverSettings.optionalLetsAdminsSend')} introdb.app ${tr('admin.serverSettings.account')}`, placeholder: 'idb_…', secret: true, mono: true, nullable: true, trim: true },
        { type: 'text', path: 'skipSegments.parentalGuideUrl', label: tr('admin.serverSettings.parentalGuideSource'), hint: tr('admin.serverSettings.optionalUrlWithAnswering'), placeholder: 'https://…/titles/{imdb}/parentsGuide', mono: true, nullable: true, trim: true },
        link('https://introdb.app'),
      ],
    },
  ];
}

export function ratingsSpec(): SectionSpec<S>[] {
  return [
    {
      title: tr('admin.serverSettings.mdblist'),
      note: `${tr('admin.serverSettings.ratingsFromImdbRotten')} mdblist.com/preferences ${tr('admin.serverSettings.1000RequestsA')}`,
      fields: [
        { type: 'text', path: 'mdblist.apiKey', label: tr('admin.serverSettings.mdblistApiKey'), secret: true, mono: true, nullable: true, trim: true },
        { type: 'bool', path: 'mdblist.ratings', label: tr('admin.serverSettings.addMdblistRatingsTo'), hint: tr('admin.serverSettings.theFetchMdblistRatings') },
        link('https://mdblist.com/preferences/'),
      ],
    },
    {
      title: tr('admin.serverSettings.ratingPosters'),
      note: tr('admin.serverSettings.postersWithRatingBadges'),
      fields: [
        { type: 'text', path: 'ratingPosters.urlTemplate', label: tr('admin.serverSettings.posterUrl'), hint: tr('admin.serverSettings.useOrAndMovie'), secret: true, mono: true, nullable: true, trim: true },
        { type: 'bool', path: 'ratingPosters.home', label: tr('admin.branding.homeRows') },
        { type: 'bool', path: 'ratingPosters.search', label: tr('admin.serverSettings.searchResults') },
        { type: 'bool', path: 'ratingPosters.detail', label: tr('admin.serverSettings.detailPages') },
      ],
    },
  ];
}

export function dvrSpec(): SectionSpec<S>[] {
  return [
    {
      fields: [
        { type: 'text', path: 'dvr.recordingsPath', label: tr('admin.serverSettings.recordingsFolder'), mono: true },
        { type: 'number', path: 'dvr.paddingBeforeMin', label: tr('admin.serverSettings.defaultStartPaddingMin'), rules: { min: 0, integer: true } },
        { type: 'number', path: 'dvr.paddingAfterMin', label: tr('admin.serverSettings.defaultEndPaddingMin'), rules: { min: 0, integer: true } },
        { type: 'bool', path: 'dvr.commercialDetection', label: tr('admin.serverSettings.detectCommercials'), hint: tr('admin.serverSettings.runsComskipOnFinished') },
        { type: 'text', path: 'dvr.comskipIni', label: tr('admin.serverSettings.comskipIniOptional'), placeholder: tr('admin.serverSettings.builtInEdlOnly'), mono: true, nullable: true, visible: (s) => !!s.dvr.commercialDetection },
        { type: 'note', text: `${tr('admin.serverSettings.comskipProgram')}: ${tr('admin.serverSettings.comskipOnTheServers')}`, visible: (s) => !!s.dvr.commercialDetection },
      ],
    },
  ];
}

export function trickplaySpec(): SectionSpec<S>[] {
  return [
    {
      note: tr('admin.serverSettings.trickplayThumbnailsShowA'),
      fields: [
        { type: 'bool', path: 'trickplay.enabled', label: tr('admin.serverSettings.generateScrubPreviews'), hint: tr('admin.serverSettings.newAndExistingMovies') },
        { type: 'number', path: 'trickplay.intervalSeconds', label: tr('admin.serverSettings.intervalSeconds'), hint: tr('admin.serverSettings.timeBetweenThumbnailsLower'), rules: { min: 2, max: 60, integer: true } },
        { type: 'number', path: 'trickplay.width', label: tr('admin.serverSettings.thumbnailWidthPx'), hint: tr('admin.serverSettings.120480320Looks'), rules: { min: 120, max: 480, integer: true } },
      ],
    },
  ];
}

export function traktSpec(): SectionSpec<S>[] {
  return [
    {
      title: 'Trakt',
      note: `${tr('admin.serverSettings.howToSetUp')}\n${steps(
        `${tr('admin.serverSettings.signInAt')} trakt.tv/oauth/applications ${tr('admin.arrSettings.andChoose')} “${tr('admin.serverSettings.newApplication')}”.`,
        `${tr('admin.serverSettings.giveItAName')}Vibe${tr('admin.serverSettings.andSetThe')} ${tr('admin.serverSettings.redirectUri')} ${tr('admin.serverSettings.to')} urn:ietf:wg:oauth:2.0:oob.`,
        `${tr('admin.serverSettings.saveThenCopyThe')} ${tr('admin.serverSettings.clientId')} ${tr('admin.network.and')} ${tr('admin.serverSettings.clientSecret2')} ${tr('admin.serverSettings.here')}`,
        `${tr('admin.serverSettings.eachUserConnectsTheir')} ${tr('admin.serverSettings.settingsConnectedServices')}.`,
      )}`,
      fields: [
        link('https://trakt.tv/oauth/applications'),
        { type: 'text', path: 'trakt.clientId', label: tr('admin.serverSettings.clientId'), mono: true, nullable: true, trim: true },
        { type: 'text', path: 'trakt.clientSecret', label: tr('admin.serverSettings.clientSecret'), secret: true, mono: true, nullable: true, trim: true },
      ],
    },
    {
      title: 'SIMKL',
      note: `${tr('admin.serverSettings.createAnAppAt')} simkl.com/settings/developer ${tr('admin.serverSettings.redirectUri2')} urn:ietf:wg:oauth:2.0:oob${tr('admin.serverSettings.andPasteItsClient')}`,
      fields: [link('https://simkl.com/settings/developer/'), { type: 'text', path: 'simkl.clientId', label: tr('admin.serverSettings.simklClientId'), mono: true, nullable: true, trim: true }],
    },
  ];
}

export function lastfmSpec(): SectionSpec<S>[] {
  return [
    {
      note: `${tr('admin.serverSettings.howToSetUp2')}\n${steps(
        `${tr('admin.serverSettings.createAnApiAccount')} last.fm/api/account/create ${tr('admin.serverSettings.theCallbackUrlCan')}`,
        `${tr('admin.serverSettings.copyThe')} ${tr('settings.security.apiKey')} ${tr('admin.network.and')} ${tr('admin.serverSettings.sharedSecret')} ${tr('admin.serverSettings.hereAndSave')}`,
        `${tr('admin.serverSettings.eachUserConnectsTheir2')} ${tr('admin.serverSettings.settingsConnectedServices')}${tr('admin.serverSettings.musicTheyPlayIs')}`,
      )}`,
      fields: [
        link('https://www.last.fm/api/account/create'),
        { type: 'text', path: 'lastfm.apiKey', label: tr('settings.security.apiKey'), mono: true, nullable: true, trim: true },
        { type: 'text', path: 'lastfm.sharedSecret', label: tr('admin.serverSettings.sharedSecret'), secret: true, mono: true, nullable: true, trim: true },
      ],
    },
  ];
}

export function ssoSpec(callback: (s: S) => ReactNode): SectionSpec<S>[] {
  return [
    {
      note: tr('admin.serverSettings.letPeopleSignIn'),
      fields: [
        { type: 'bool', path: 'oidc.enabled', label: tr('admin.serverSettings.enableSingleSignOn'), hint: tr('admin.serverSettings.showsASignIn') },
        { type: 'custom', render: (s) => callback(s) },
      ],
    },
    {
      fields: [
        { type: 'text', path: 'oidc.issuer', label: tr('admin.serverSettings.issuerUrl'), hint: tr('admin.serverSettings.theProvidersIssuerVibe'), placeholder: 'https://auth.example.com/application/o/vibe/', mono: true, nullable: true, trim: true },
        { type: 'text', path: 'oidc.clientId', label: tr('admin.serverSettings.clientId'), mono: true, nullable: true, trim: true },
        { type: 'text', path: 'oidc.clientSecret', label: tr('admin.serverSettings.clientSecret'), secret: true, mono: true, nullable: true, trim: true },
        { type: 'text', path: 'oidc.buttonLabel', label: tr('admin.serverSettings.buttonLabel'), placeholder: tr('admin.serverSettings.signInWithSso') },
        { type: 'bool', path: 'oidc.autoCreateUsers', label: tr('admin.serverSettings.createAccountsOnFirst'), hint: tr('admin.serverSettings.whenOffOnlyPeople') },
      ],
    },
    {
      fields: [
        { type: 'text', path: 'oidc.groupsClaim', label: tr('admin.serverSettings.groupsClaim'), hint: tr('admin.serverSettings.usuallyGroups'), placeholder: 'groups', mono: true },
        { type: 'text', path: 'oidc.adminGroup', label: tr('admin.serverSettings.adminGroup'), hint: tr('admin.serverSettings.membersBecomeAdministrators'), placeholder: 'vibe-admins', nullable: true, trim: true },
        { type: 'text', path: 'oidc.allowedGroup', label: tr('admin.serverSettings.allowedGroup'), hint: tr('admin.serverSettings.ifSetOnlyMembers'), placeholder: 'vibe-users', nullable: true, trim: true },
      ],
    },
  ];
}

export function dlnaSpec(ctx: SpecContext): SectionSpec<S>[] {
  const userLabel = (u: User) =>
    `${u.displayName || u.username}${u.isAdmin ? ` ${tr('admin.serverSettings.admin')}` : ''}${u.maxContentRating ? ` ${tr('admin.serverSettings.upTo', { maxContentRating: u.maxContentRating })}` : ''}`;
  return [
    {
      note: `${tr('admin.serverSettings.shareYourLibrariesWith')} ${tr('admin.serverSettings.localNetwork')}. ${tr('admin.serverSettings.findAutomatically')}`,
      fields: [
        { type: 'bool', path: 'dlna.enabled', label: tr('admin.serverSettings.enableDlnaServer') },
        { type: 'text', path: 'dlna.friendlyName', label: tr('admin.serverSettings.friendlyName'), hint: tr('admin.serverSettings.whatTvsShowIn'), nullable: true },
        {
          type: 'select',
          path: 'dlna.userId',
          label: tr('admin.serverSettings.browseAsUser'),
          hint: tr('admin.serverSettings.requiredDlnaHasNo'),
          options: (s) => [
            { value: null, label: tr('admin.serverSettings.chooseAUserDlna') },
            ...ctx.users.filter((u) => !u.disabled || u.id === s.dlna.userId).map((u) => ({ value: u.id, label: userLabel(u) })),
          ],
        },
        { type: 'note', tone: 'warning', text: `${tr('admin.serverSettings.dlnaHas')} ${tr('admin.serverSettings.noSignIn')}${tr('admin.serverSettings.anyoneOnYourNetwork')}` },
      ],
    },
  ];
}
