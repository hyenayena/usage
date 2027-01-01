import {appendFile, mkdir, readdir, readFile, rm} from 'node:fs/promises';
import path from 'node:path';
import type {Logger} from '../../../src/api.js';
import type {UsageNote} from './deps/chat.js';

export type Entry = UsageNote & {at: number};
export type Sum = {calls: number; read: number; again: number; written: number; about: boolean; runs: number; failed: number; stopped: number; tools: number; ms: number};

export const KEEP_MONTHS = 13;
const FILE = /^\d{4}-\d{2}\.jsonl$/;
const pad = (n: number): string => String(n).padStart(2, '0');
const monthOf = (at: number): string => `${new Date(at).getFullYear()}-${pad(new Date(at).getMonth() + 1)}`;
export const dayStart = (at: number, back = 0): number => {
	const d = new Date(at);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
};

/** What counts towards a limit: all but what was read again from a cache, which costs next to nothing. */
export const counted = (n: Pick<UsageNote, 'input' | 'cacheWrite' | 'output'>): number => n.input + n.cacheWrite + n.output;

const isCount = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const isEntry = (v: unknown): v is Entry => {
	const e = v as Partial<Entry> | null;
	const a = e?.agent;
	return typeof e === 'object' && e !== null && [e.at, e.calls, e.input, e.cacheRead, e.cacheWrite, e.output].every(isCount) && typeof e.provider === 'string' && typeof e.purpose === 'string' && (a === undefined || (typeof a === 'object' && a !== null && typeof a.type === 'string' && [a.runs, a.failed, a.stopped, a.tools, a.ms].every(isCount)));
};

export type Ledger = Awaited<ReturnType<typeof openLedger>>;

/** Every note on a line of its month's file, and today's sums in memory: a limit is asked for at once. */
export async function openLedger(dir: string, log: Logger, now: () => number = Date.now) {
	await mkdir(dir, {recursive: true, mode: 0o700});
	const months = (await readdir(dir)).filter(f => FILE.test(f)).sort();
	for (const old of months.slice(0, -KEEP_MONTHS)) await rm(path.join(dir, old), {force: true});

	const readMonth = async (file: string): Promise<Entry[]> => {
		let text: string;
		try {
			text = await readFile(path.join(dir, file), 'utf8');
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
			throw err;
		}
		return text.split('\n').flatMap(line => {
			if (!line) return [];
			try {
				const v: unknown = JSON.parse(line);
				return isEntry(v) ? [v] : [];
			} catch {
				// quiet: a line cut by a stop; the rest counts
				return [];
			}
		});
	};
	let writing: Promise<void> = Promise.resolve();
	const read = async (from: number): Promise<Entry[]> => {
		await writing;
		const files = (await readdir(dir)).filter(f => FILE.test(f) && f >= `${monthOf(from)}.jsonl`).sort();
		return (await Promise.all(files.map(readMonth))).flat().filter(e => e.at >= from);
	};

	let day = dayStart(now());
	const today = new Map<string, number>();
	const count = (e: Entry): void => void today.set(e.provider, (today.get(e.provider) ?? 0) + counted(e));
	for (const e of await read(day)) count(e);

	return {
		add(note: UsageNote): void {
			const e: Entry = {at: now(), ...note};
			if (dayStart(e.at) !== day) {
				day = dayStart(e.at);
				today.clear();
			}
			count(e);
			writing = writing.then(() => appendFile(path.join(dir, `${monthOf(e.at)}.jsonl`), `${JSON.stringify(e)}\n`, {mode: 0o600})).catch((err: unknown) => log.error('usage not written', {error: String(err)}));
		},
		read,
		/** Tokens of today that count towards a limit; of one provider or of all. */
		today(provider?: string): number {
			if (dayStart(now()) !== day) return 0;
			return provider === undefined ? [...today.values()].reduce((a, b) => a + b, 0) : (today.get(provider) ?? 0);
		},
		flushed: (): Promise<void> => writing,
	};
}

/** Sums by any part of the notes, the largest first. */
export function sumBy(entries: readonly Entry[], key: (e: Entry) => string): [string, Sum][] {
	const out = new Map<string, Sum>();
	for (const e of entries) {
		const k = key(e);
		const s = out.get(k) ?? {calls: 0, read: 0, again: 0, written: 0, about: false, runs: 0, failed: 0, stopped: 0, tools: 0, ms: 0};
		const a = e.agent;
		out.set(k, {calls: s.calls + e.calls, read: s.read + e.input + e.cacheWrite, again: s.again + e.cacheRead, written: s.written + e.output, about: s.about || e.about === true, runs: s.runs + (a?.runs ?? 0), failed: s.failed + (a?.failed ?? 0), stopped: s.stopped + (a?.stopped ?? 0), tools: s.tools + (a?.tools ?? 0), ms: s.ms + (a?.ms ?? 0)});
	}
	return [...out].sort(([, a], [, b]) => b.read + b.written - a.read - a.written);
}
