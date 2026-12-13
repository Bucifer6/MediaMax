import { config } from '../config.js';
import { PRODUCT_NAME } from './product.js';

/** Public HTTP/discovery identity. Persisted provider-specific overrides still take precedence. */
export const USER_AGENT = `${PRODUCT_NAME}/${config.version}`;

/** The project's page: a fork that sets MEDIAMAX_UPDATE_REPO (its own updates) is reached at its own repository. */
export const PROJECT_URL = `https://github.com/${process.env.MEDIAMAX_UPDATE_REPO || 'Bucifer6/MediaMax'}`;

/**
 * For services that ask who is calling and how to reach them (MusicBrainz, MET-style weather APIs, Schedules Direct):
 * "Vibe/<version> ( https://github.com/… )". It names the project, never this server or its owner.
 */
export const CONTACT_USER_AGENT = `${USER_AGENT} ( ${PROJECT_URL} )`;
