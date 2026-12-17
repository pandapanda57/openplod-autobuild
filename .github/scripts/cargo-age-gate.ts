/**
 * Holds back crate versions published less than MIN_AGE seconds ago (Cargo has no built-in
 * release-age setting). Handles one too-new crate at a time, pinning it to the newest compatible,
 * non-yanked version that is old enough, then re-reads Cargo.lock (a pin can move other crates).
 * If a too-new crate cannot be pinned (another updated crate requires it), the whole Rust update
 * for this lockfile is rolled back to the pre-update copy: no crate younger than MIN_AGE ships,
 * and the update is retried on the next daily run.
 * Security fixes have no age rule (2026-12-17, owner's decision): a crate that has a
 * non-informational OSV advisory in the old lockfile is never held back, so its newest compatible
 * version (the fix) ships at once. After a roll-back, each such crate is updated on its own
 * (`cargo update -p`), with the crates that the fix needs, also with no age rule.
 * Exit code 0 either way; 1 only on errors.
 *
 * Usage: bun cargo-age-gate.ts <crate dir> <Cargo.lock copy from before cargo update> <min age s>
 */
import { appendFileSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Pkg = { name: string; version: string; source?: string };
const [dir, beforePath, minAgeText] = process.argv.slice(2);
const minAgeMs = Number(minAgeText) * 1000;
if (!dir || !beforePath || !Number.isFinite(minAgeMs)) throw new Error('usage: cargo-age-gate.ts <dir> <before.lock> <seconds>');

const lockPath = join(dir, 'Cargo.lock');
const manifest = join(dir, 'Cargo.toml');
const lock = (path: string): Pkg[] => (Bun.TOML.parse(readFileSync(path, 'utf8')) as { package?: Pkg[] }).package ?? [];
const registry = (pkg: Pkg) => pkg.source?.startsWith('registry+') ?? false;
const ids = (path: string) => new Set(lock(path).filter(registry).map(p => `${p.name}@${p.version}`));
const parse = (v: string) => /^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null;
const compare = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const compatible = (a: number[], b: number[]) => a[0] === b[0] && (a[0] !== 0 || a[1] === b[1]) && (a[0] !== 0 || a[1] !== 0 || a[2] === b[2]);
const headers = { 'User-Agent': 'openplod-autobuild (GitHub Actions release-age check)' };
const now = Date.now();

const versionsCache = new Map<string, { num: string; created_at: string; yanked: boolean }[]>();
async function versions(name: string) {
  if (!versionsCache.has(name)) {
    const response = await fetch(`https://crates.io/api/v1/crates/${encodeURIComponent(name)}/versions?per_page=100`, { headers });
    if (!response.ok) throw new Error(`crates.io lookup failed for ${name}: HTTP ${response.status}`);
    versionsCache.set(name, ((await response.json()) as { versions: { num: string; created_at: string; yanked: boolean }[] }).versions);
    await Bun.sleep(1100); // crates.io asks automated clients for at most one request per second
  }
  return versionsCache.get(name)!;
}

const note = (text: string) => {
  console.log(`[age-gate] ${text}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
};
const cargo = (args: string[]) => Bun.spawnSync(['cargo', 'update', '--manifest-path', manifest, ...args], { stdout: 'inherit', stderr: 'inherit' }).exitCode === 0;

/**
 * Pins each crate version not in `baseline` that is younger than MIN_AGE to an older compatible
 * version. Returns null when every new version is old enough, else the reason it could not settle.
 */
async function settle(baseline: Set<string>): Promise<string | null> {
  for (let round = 1; round <= 40; round++) {
    let young: { pkg: Pkg; fallback: string | null } | null = null;
    for (const pkg of lock(lockPath).filter(p => registry(p) && !baseline.has(`${p.name}@${p.version}`))) {
      if (securityFixes.has(pkg.name)) continue; // a security fix ships at once
      const list = await versions(pkg.name);
      const entry = list.find(v => v.num === pkg.version);
      if (!entry || now - Date.parse(entry.created_at) >= minAgeMs) continue;
      const current = parse(pkg.version);
      const fallback = current ? list.filter(v => !v.yanked && now - Date.parse(v.created_at) >= minAgeMs)
        .map(v => ({ num: v.num, parsed: parse(v.num) })).filter(v => v.parsed && compatible(v.parsed, current) && compare(v.parsed, current) < 0)
        .sort((a, b) => compare(b.parsed!, a.parsed!))[0]?.num ?? null : null;
      young = { pkg, fallback };
      break;
    }
    if (!young) return null;
    const { pkg, fallback } = young;
    if (!fallback) return `${pkg.name} ${pkg.version} is less than a day old and has no older compatible version`;
    console.log(`[age-gate] holding back ${pkg.name} ${pkg.version} -> ${fallback}`);
    if (!cargo(['-p', `${pkg.name}@${pkg.version}`, '--precise', fallback])) return `${pkg.name} ${pkg.version} is less than a day old and another updated crate requires it`;
  }
  return 'crate versions did not settle after 40 rounds';
}

/** Crates in a lockfile with a non-informational OSV advisory (names and versions only are sent). */
async function vulnerable(path: string): Promise<Pkg[]> {
  const pkgs = lock(path).filter(registry);
  const response = await fetch('https://api.osv.dev/v1/querybatch', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queries: pkgs.map(p => ({ package: { ecosystem: 'crates.io', name: p.name }, version: p.version })) }) });
  if (!response.ok) throw new Error(`OSV query failed: HTTP ${response.status}`);
  const results = ((await response.json()) as { results: { vulns?: { id: string }[] }[] }).results;
  const found: Pkg[] = [];
  for (const [index, result] of results.entries()) {
    for (const { id } of result.vulns ?? []) {
      const detail = await (await fetch(`https://api.osv.dev/v1/vulns/${id}`)).json() as {
        database_specific?: { informational?: string }; affected?: { database_specific?: { informational?: string } }[] };
      const informational = detail.database_specific?.informational ?? detail.affected?.find(a => a.database_specific?.informational)?.database_specific?.informational;
      if (!informational) { found.push(pkgs[index]); break; }
    }
  }
  return found;
}

/** After a roll-back: update only the crates with an advisory, one at a time, with no age rule. */
async function securityUpdates(fixes: Pkg[]) {
  for (const pkg of fixes) {
    const snapshot = readFileSync(lockPath, 'utf8');
    const baseline = ids(lockPath);
    if (!cargo(['-p', `${pkg.name}@${pkg.version}`])) { writeFileSync(lockPath, snapshot); note(`Security update of ${pkg.name} ${pkg.version} in ${dir} failed in cargo. It stays on ${pkg.version}.`); continue; }
    const after = lock(lockPath).find(p => registry(p) && p.name === pkg.name && !baseline.has(`${p.name}@${p.version}`));
    note(`Security update in ${dir}: ${pkg.name} ${pkg.version} -> ${after?.version ?? 'unchanged'} (no age rule; other crates stay on the old lockfile).`);
  }
}

const fixes = await vulnerable(beforePath);
const securityFixes = new Set(fixes.map(pkg => pkg.name));
if (fixes.length) console.log(`[age-gate] ${dir}: security fixes ship at once for ${[...securityFixes].join(', ')}`);
const problem = await settle(ids(beforePath));
if (!problem) { console.log(`[age-gate] ${dir}: every new crate version is at least ${minAgeText} s old`); process.exit(0); }
copyFileSync(beforePath, lockPath);
note(`Rust crates in ${dir} were not updated today: ${problem}. The next daily run tries again.`);
await securityUpdates(fixes);
process.exit(0);
