import type { HwMethodResult } from '@mediamax/shared';

/** A device's name as people know it, without marks and a processor's clock. */
export const plainName = (name: string): string => name.replace(/\((?:R|TM)\)/gi, '').replace(/(?:\bCPU\s*)?@.*$/, '').replace(/\s+/g, ' ').trim();

/** The same of a processor by its hardware test, which puts its threads into its name (hwdetect.ts processorName). */
export const nameOfProcessor = ({ deviceName, label }: Pick<HwMethodResult, 'deviceName' | 'label'>): string => plainName((deviceName ?? label).replace(/^CPU \((.*), \d+ threads\)$/, '$1'));
