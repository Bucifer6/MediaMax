// Lets the plain-Node tests (npm test) load app modules the way Metro does: `@/…` means src/, and an import may leave
// out `.ts` / `.tsx` or point at a folder's index. Hooks are in ts-resolve-hooks.mjs.
import { register } from 'node:module';

register('./ts-resolve-hooks.mjs', import.meta.url);
