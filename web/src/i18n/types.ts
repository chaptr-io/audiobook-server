import type admin from './locales/en/admin.json';
import type batch from './locales/en/batch.json';
import type book from './locales/en/book.json';
import type collections from './locales/en/collections.json';
import type common from './locales/en/common.json';
import type inbox from './locales/en/inbox.json';
import type library from './locales/en/library.json';
import type nav from './locales/en/nav.json';
import type player from './locales/en/player.json';
import type settings from './locales/en/settings.json';
import type stats from './locales/en/stats.json';

export const I18N_NAMESPACES = [
  'common',
  'nav',
  'player',
  'library',
  'book',
  'settings',
  'inbox',
  'admin',
  'stats',
  'collections',
  'batch',
] as const;
export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

export interface I18nResources {
  common: typeof common;
  nav: typeof nav;
  player: typeof player;
  library: typeof library;
  book: typeof book;
  settings: typeof settings;
  inbox: typeof inbox;
  admin: typeof admin;
  stats: typeof stats;
  collections: typeof collections;
  batch: typeof batch;
}

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: I18nResources;
  }
}
