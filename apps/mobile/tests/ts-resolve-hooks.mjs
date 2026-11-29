// Resolve hooks for ts-resolve.mjs: Metro-style module paths for the plain-Node tests.
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC = new URL('../src/', import.meta.url);
const TRY = ['.ts', '.tsx', '/index.ts', '/index.tsx'];

export async function resolve(specifier, context, next) {
  let spec = specifier.startsWith('@/') ? new URL(specifier.slice(2), SRC).href : specifier;
  if ((spec.startsWith('.') || spec.startsWith('file:')) && context.parentURL?.startsWith('file:')) {
    const url = new URL(spec, context.parentURL);
    const path = fileURLToPath(url);
    if (!existsSync(path) || statSync(path).isDirectory()) {
      const hit = TRY.find((ext) => existsSync(path + ext));
      if (hit) return next(pathToFileURL(path + hit).href, context);
    }
    spec = url.href;
  }
  return next(spec, context);
}
