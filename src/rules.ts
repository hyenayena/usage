import {readFileSync} from 'node:fs';
import path from 'node:path';
import type {Logger, SettingsTab} from '../../../src/api.js';
import {EXTRA_CALLS, type ExtraCall} from './deps/chat.js';
import {writeFileAtomic} from './deps/host.js';
import type {Ledger} from './ledger.js';

/** Tokens a day by provider (`all`: together), and the extra calls that are switched off. */
export type Rules = {limits: Record<string, number>; off: ExtraCall[]};

export const ALL = 'all';
const NAME = /^[a-z][a-z0-9-]{0,39}$/;
export const isExtra = (v: string): v is ExtraCall => Object.hasOwn(EXTRA_CALLS, v);
export const isName = (v: string): boolean => NAME.test(v);
const isLimit = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

const TOKENS = {k: 1e3, m: 1e6} as const;
/** 500000, 500k or 1.5m; undefined when it is none. */
export function readTokens(text: string): number | undefined {
	const m = /^(\d{1,12}(?:\.\d{1,3})?)([km]?)$/i.exec(text);
	if (!m) return undefined;
	const n = Math.round(Number(m[1]) * (m[2] ? TOKENS[m[2].toLowerCase() as 'k' | 'm'] : 1));
	return isLimit(n) ? n : undefined;
}
export const tokens = (n: number): string => (n < 1000 ? `${n}` : n < 1e6 ? `${(n / 1e3).toFixed(1)}k` : `${(n / 1e6).toFixed(2)}M`);

/** Read anew at each use: a window may change them while the service works. */
export function createRules(dir: string, log: Logger) {
	const file = path.join(dir, 'rules.json');
	// `last` is what counts while the file cannot be read: a limit does not vanish with a damaged file.
	let last: Rules = {limits: {}, off: []};
	const load = (): Rules => {
		try {
			const v = JSON.parse(readFileSync(file, 'utf8')) as {limits?: unknown; off?: unknown};
			const limits = Object.fromEntries(Object.entries(Object(v.limits) as Record<string, unknown>).filter((e): e is [string, number] => isName(e[0]) && isLimit(e[1])));
			last = {limits, off: Array.isArray(v.off) ? v.off.filter((x): x is ExtraCall => typeof x === 'string' && isExtra(x)) : []};
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === 'ENOENT') last = {limits: {}, off: []};
			else log.warn('usage limits unreadable; the last known ones count', {error: String(err)});
		}
		return last;
	};
	const save = (r: Rules): Promise<void> => writeFileAtomic(file, `${JSON.stringify(r)}\n`);
	return {
		load,
		setLimit: async (name: string, limit: number | undefined): Promise<void> => {
			const r = load();
			const {[name]: _, ...rest} = r.limits;
			await save({...r, limits: limit === undefined ? rest : {...rest, [name]: limit}});
			log.info('usage limit set', {name, limit: limit ?? 'none'});
		},
		setExtra: async (what: ExtraCall, on: boolean): Promise<void> => {
			const r = load();
			await save({...r, off: on ? r.off.filter(x => x !== what) : [...new Set([...r.off, what])]});
			log.info('extra calls switched', {what, on});
		},
	};
}
export type RuleStore = ReturnType<typeof createRules>;

/** Why no model may be started now for this; undefined: it may. */
export function refusal(rules: Rules, ledger: Pick<Ledger, 'today'>, what: string, provider: string): string | undefined {
	if (isExtra(what) && rules.off.includes(what)) return `These calls are switched off (usage extra ${what} on)`;
	for (const [name, used] of [[provider, ledger.today(provider)], [ALL, ledger.today()]] as const) {
		const limit = rules.limits[name];
		if (limit !== undefined && used >= limit) return `Today's limit ${name === ALL ? 'of all models together' : `of ${name}`} is used up: ${tokens(used)} of ${tokens(limit)} tokens. Only the user raises it (usage limit)${name === ALL ? '' : '; a model of another provider may do the work'}`;
	}
	return undefined;
}

export const usageTab = (rules: RuleStore): SettingsTab => ({
	title: 'Usage',
	settings: (Object.keys(EXTRA_CALLS) as ExtraCall[]).map(what => ({
		key: `extra-${what}`,
		label: `Extra calls: ${what}`,
		description: EXTRA_CALLS[what],
		options: [
			{value: 'on', label: 'On'},
			{value: 'off', label: 'Off', description: 'no tokens go to it'},
		],
		get: () => (rules.load().off.includes(what) ? 'off' : 'on'),
		set: (value: string) => rules.setExtra(what, value === 'on'),
	})),
});
