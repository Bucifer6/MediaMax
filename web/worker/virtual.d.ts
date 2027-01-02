// What vite.worker.config.ts makes of the catalogues: the picked texts, English with the page and each other language in a file of its own.
declare module 'virtual:worker-texts' {
  type Catalog = import('../src/i18n/core').Catalog;
  export const en: Catalog;
  export const others: Partial<Record<import('../src/i18n/core').LocaleCode, () => Promise<{ default: Catalog }>>>;
}
