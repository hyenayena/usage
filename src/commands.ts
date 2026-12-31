import type {Command, CommandContext} from '../../../src/api.js';
import {EXTRA_CALLS, type ExtraCall, type WorkPlace} from './deps/chat.js';
import {commandError, sanitizeText} from './deps/core.js';
import {dayStart, sumBy, type Entry, type Ledger, type Sum} from './ledger.js';
import {ALL, isExtra, isName, readTokens, tokens, usageTab, type RuleStore} from './rules.js';

export type CommandDeps = {ledger: Ledger; rules: RuleStore; place: (ctx: CommandContext) => WorkPlace; now?: () => number};

const PERIODS = {today: 0, week: 6, month: 29} as const;
const BY: Record<string, (e: Entry) => string> = {
	provider: e => e.provider,
	model: e => `${e.provider} ${e.model ?? '(model not told)'}`,
	role: e => e.role ?? '(no role)',
	purpose: e => e.purpose,
	work: e => (e.work === undefined ? '(the chats themselves)' : `${e.session?.slice(0, 8) ?? ''} ${e.work}${e.role === undefined ? '' : ` ${e.role}`}`.trim()),
	agent: e => (e.agent === undefined ? '(the chats themselves)' : `${e.agent.type}${e.role === undefined ? '' : ` (called by ${e.role})`}`),
	chat: e => e.session?.slice(0, 8) ?? '(no chat)',
	day: e => {
		const d = new Date(dayStart(e.at));
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	},
};
const SHOW = 'usage show [period] [--by <what>] [--here]';
const ROWS = 30;
const time = (ms: number): string => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`);
/** How the runs of an agent went: whether it is worth its tokens. */
const runs = (s: Sum): string => (s.runs === 0 ? '' : `; ${s.runs} ${s.runs === 1 ? 'run' : 'runs'}${s.failed > 0 ? `, ${s.failed} failed` : ''}${s.stopped > 0 ? `, ${s.stopped} stopped` : ''}, on average ${Math.round(s.tools / s.runs)} actions in ${time(s.ms / s.runs)}`);
const plain = (s: string): string => sanitizeText(s, 80);
const wrong = (line: string): Error => commandError('usage', `Usage: ${line}`);

export function createCommand({ledger, rules, place, now = Date.now}: CommandDeps): Command {
	// What the user set to save tokens, only the user changes; auto mode does not answer it.
	const agree = async (ctx: CommandContext, question: string): Promise<void> => {
		if (ctx.confirm && !(await ctx.confirm(question))) throw commandError('failed', 'The user did not agree; nothing was changed');
		if (!ctx.confirm && ctx.caller !== undefined) throw commandError('failed', 'Only the user can agree to this, and nobody can be asked here');
	};
	const show = async (args: string[], ctx: CommandContext): Promise<void> => {
		const here = args.includes('--here');
		const words = args.filter(a => a !== '--here');
		const at = words.indexOf('--by');
		const by = at < 0 ? 'provider' : words.splice(at, 2)[1];
		const period = words.shift() ?? 'today';
		if (words.length > 0 || by === undefined || !Object.hasOwn(BY, by) || !Object.hasOwn(PERIODS, period)) throw wrong(SHOW);
		const session = here ? place(ctx).session : undefined;
		if (here && session === undefined) return ctx.print('This chat has used nothing yet.');
		const entries = (await ledger.read(dayStart(now(), PERIODS[period as keyof typeof PERIODS]))).filter(e => !here || e.session === session);
		if (entries.length === 0) ctx.print('Nothing was used.');
		const rows = sumBy(entries, BY[by]!);
		for (const [name, s] of rows.slice(0, ROWS)) ctx.print(`${plain(name)}  ${s.about ? 'about ' : ''}${tokens(s.read + s.written)} tokens: read ${tokens(s.read)}, written ${tokens(s.written)}${s.again > 0 ? `; ${tokens(s.again)} read again from a cache` : ''}${by === 'agent' ? runs(s) : ''}`);
		if (rows.length > ROWS) ctx.print(`and ${rows.length - ROWS} more`);
		if (rows.length > 1) {
			const [[, all]] = sumBy(entries, () => '') as [[string, Sum]];
			ctx.print(`Together  ${all.about ? 'about ' : ''}${tokens(all.read + all.written)} tokens`);
		}
		limits(ctx);
	};
	const limits = (ctx: CommandContext): void => {
		const r = rules.load();
		for (const [name, limit] of Object.entries(r.limits)) ctx.print(`Limit of ${name === ALL ? 'all together' : name}: ${tokens(ledger.today(name === ALL ? undefined : name))} of ${tokens(limit)} today`);
		if (r.off.length > 0) ctx.print(`Extra calls switched off: ${r.off.join(', ')}`);
	};

	return {
		name: 'usage',
		description: 'Tokens the models took, the limits of a day and the extra calls',
		usage: 'usage <subcommand>',
		args: [{name: 'subcommand', description: 'What to do'}],
		service: true,
		agent: 'safe',
		settings: usageTab(rules),
		subcommands: [
			{
				name: 'show',
				usage: SHOW,
				description: 'Tokens of a period, summed by what you name',
				agent: 'safe',
				args: [
					{name: 'period', description: 'today (default), week or month: the last 7 or 30 days', optional: true},
				],
				options: [{name: '--by', value: '<what>', description: 'provider (default), model, role (in a team), work (s1.2), agent (the provider\'s own agents), purpose, chat or day'}, {name: '--here', description: 'Only this chat with its subchats'}],
				notes: ['"about": a provider told no numbers, so they are reckoned from the size of the chat or the text'],
			},
			{
				name: 'limit',
				usage: 'usage limit [provider] [tokens]',
				description: 'Limits of a day: shows them, or sets one; the user is asked',
				agent: 'safe',
				args: [
					{name: 'provider', description: `Its name, or ${ALL} for all together`, optional: true},
					{name: 'tokens', description: '500k, 2m; none takes the limit away', optional: true},
				],
				notes: ['At a limit no subchat, team step, picture, report turn or extra call begins. Your own messages always go. What is read again from a cache does not count'],
			},
			{
				name: 'extra',
				usage: 'usage extra [call] [state]',
				description: 'Calls of a model that no message asked for: shows them, or switches one; the user is asked',
				agent: 'safe',
				args: [
					{name: 'call', description: Object.keys(EXTRA_CALLS).join(', '), optional: true},
					{name: 'state', description: 'on or off', optional: true},
				],
			},
		],
		run: async ([sub = 'show', ...args], ctx) => {
			switch (sub) {
				case 'show':
					return show(args, ctx);
				case 'limit': {
					if (args.length === 0) {
						if (Object.keys(rules.load().limits).length === 0) ctx.print('No limits.');
						return limits(ctx);
					}
					const [name, text] = args;
					const limit = text === 'none' ? undefined : readTokens(text ?? '');
					if (args.length !== 2 || !isName(name!) || (limit === undefined && text !== 'none')) throw wrong('usage limit [provider] [tokens]');
					const now = rules.load().limits[name!];
					await agree(ctx, `Change the limit of a day of ${name === ALL ? 'all models together' : name}: ${now === undefined ? 'none' : tokens(now)}, then ${limit === undefined ? 'none' : `${tokens(limit)} tokens`}?`);
					await rules.setLimit(name!, limit);
					return ctx.print(limit === undefined ? `No limit for ${name} now.` : `${name} may take ${tokens(limit)} tokens a day.`);
				}
				case 'extra': {
					const [what, state] = args;
					if (what === undefined) {
						for (const [name, about] of Object.entries(EXTRA_CALLS)) ctx.print(`${name}  ${rules.load().off.includes(name as ExtraCall) ? 'off' : 'on'}  ${about}`);
						return;
					}
					if (args.length !== 2 || !isExtra(what) || (state !== 'on' && state !== 'off')) throw wrong(`usage extra [${Object.keys(EXTRA_CALLS).join('|')}] [on|off]`);
					await agree(ctx, `Switch ${state} the extra calls "${what}": ${EXTRA_CALLS[what]}?`);
					await rules.setExtra(what, state === 'on');
					return ctx.print(`${what} is ${state} now.`);
				}
				default:
					throw commandError('usage', `Unknown subcommand "${plain(sub)}". See "help usage"`);
			}
		},
	};
}
