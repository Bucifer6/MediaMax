/** Compare versions like semver: numbers, then pre-releases before the release, pre-release parts numerically. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [main, pre] = v.replace(/^v/i, '').split('-', 2);
    return { nums: main.split('.').map((x) => parseInt(x, 10) || 0), pre: pre ? pre.split('.') : null };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length, 3); i++) {
    const d = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (d) return d;
  }
  if (!pa.pre || !pb.pre) return pa.pre ? -1 : pb.pre ? 1 : 0;
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i++) {
    const x = pa.pre[i];
    const y = pb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    if (!nx && x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** The build code release builds carry (app.config.ts versionCodeOf, kept in step). */
export function versionCodeOf(version: string): number | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-[a-z]*\.?(\d+)?)?/i.exec(version);
  if (!m) return undefined;
  const base = (Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3])) * 100;
  return base + (/^v?\d+\.\d+\.\d+-/i.test(version) ? Math.min(98, Number(m[4] ?? 0)) : 99);
}
