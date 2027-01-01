import assert from 'node:assert/strict';
import {appendFileSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import type {CommandContext, Logger, PluginHost} from '../../../src/api.js';
import {createCommand} from '../src/commands.js';
import {noteUsage, usageRefusal, type UsageNote, type WorkPlace} from '../src/deps/chat.js';
import {checkCommandDocs} from '../src/deps/core.js';
import {noopLog} from '../src/deps/host.js';
import plugin from '../src/index.js';
import {openLedger} from '../src/ledger.js';
import {createRules, readTokens, refusal} from '../src/rules.js';

const log = noopLog as Logger;
const DAY = 86_400_000;
const note = (o: Partial<UsageNote> = {}): UsageNote => ({calls: 1, input: 100, cacheRead: 5000, cacheWrite: 50, output: 50, provider: 'a', purpose: 'chat', session: 'chat-one', ...o});

async function setup() {
	const dir = mkdtempSync(path.join(tmpdir(), 'usage-'));
	const clock = {now: new Date(2026, 5, 15, 12).getTime()};
	const now = (): number => clock.now;
	const ledger = await openLedger(path.join(dir, 'months'), log, now);
	const rules = createRules(dir, log);
	const command = createCommand({ledger, rules, now, place: () => ({session: 'chat-one'}) as unknown as WorkPlace});
	const asked: string[] = [];
	const run = async (line: string, o: {yes?: boolean; caller?: string} = {}): Promise<string> => {
		const out: string[] = [];
		await command.run(line.split(' '), {print: (s: string) => void out.push(s), ...(o.caller && {caller: o.caller}), ...(o.yes !== undefined && {confirm: async (q: string) => (asked.push(q), o.yes!)})} as unknown as CommandContext);
		return out.join('\n');
	};
	return {dir, clock, now, ledger, rules, run, asked, command};
}

test('the command describes itself', async () => {
	assert.deepEqual(checkCommandDocs((await setup()).command), []);
});

test('sums by provider, model, role and chat', async () => {
	const s = await setup();
	s.ledger.add(note({model: 'big'}));
	s.ledger.add(note({provider: 'b', purpose: 'subchat', role: 'coder', input: 1000, about: true}));
	s.ledger.add(note({provider: 'b', session: 'chat-two'}));
	assert.equal(await s.run('show'), 'b  about 1.3k tokens: read 1.2k, written 100; 10.0k read again from a cache\na  200 tokens: read 150, written 50; 5.0k read again from a cache\nTogether  about 1.5k tokens');
	assert.match(await s.run('show today --by role'), /^coder {2}about 1\.1k/);
	assert.match(await s.run('show --by model'), /a big {2}200/);
	assert.match(await s.run('show week --by purpose --here'), /Together {2}about 1\.3k/);
	for (const bad of ['show year', 'show --by', 'show --by colour', 'show today week']) await assert.rejects(s.run(bad), /Usage/);
});

test('sums by work and by the agents of the provider, with how their runs went', async () => {
	const s = await setup();
	const agent = {type: 'Explore', runs: 3, failed: 1, stopped: 0, tools: 30, ms: 270_000};
	s.ledger.add(note({work: 's1.2', role: 'coder', purpose: 'subchat', model: 'big'}));
	s.ledger.add(note({work: 's1.2', role: 'coder', purpose: 'subchat', model: 'small', input: 900, agent}));
	s.ledger.add(note());
	assert.match(await s.run('show --by work'), /^chat-one s1\.2 coder {2}1\.2k[^]*\(the chats themselves\) {2}200/);
	assert.match(await s.run('show --by agent'), /^Explore \(called by coder\) {2}1\.0k[^\n]*; 3 runs, 1 failed, on average 10 actions in 2m\n\(the chats themselves\) {2}400/);
	assert.match(await s.run('show --by model'), /a small {2}1\.0k/);
	assert.equal(s.ledger.today('a'), 1400, 'the limit of a day counts them as before');
	await s.ledger.flushed();
	assert.equal((await openLedger(path.join(s.dir, 'months'), log, s.now)).today('a'), 1400);
});

test('days and months: a new day starts at nothing, an old one is still shown', async () => {
	const s = await setup();
	s.ledger.add(note());
	assert.equal(s.ledger.today('a'), 200);
	s.clock.now += 20 * DAY;
	assert.equal(s.ledger.today('a'), 0);
	s.ledger.add(note());
	assert.equal(s.ledger.today(), 200);
	assert.match(await s.run('show month --by day'), /2026-06-15[^]*Together {2}400/);
	assert.match(await s.run('show week'), /^a {2}200/);
});

test('a restart keeps the count of the day; a cut line does not matter', async () => {
	const s = await setup();
	s.ledger.add(note());
	await s.ledger.flushed();
	appendFileSync(path.join(s.dir, 'months', '2026-06.jsonl'), '{"at":17');
	assert.equal((await openLedger(path.join(s.dir, 'months'), log, s.now)).today('a'), 200);
});

test('a limit stops new work, says what to do, and another provider goes on', async () => {
	const s = await setup();
	await s.run('limit a 200');
	assert.equal(refusal(s.rules.load(), s.ledger, 'work', 'a'), undefined);
	s.ledger.add(note());
	assert.match(refusal(s.rules.load(), s.ledger, 'work', 'a') ?? '', /limit of a is used up: 200 of 200 tokens.*another provider/);
	assert.equal(refusal(s.rules.load(), s.ledger, 'work', 'b'), undefined);
	await s.run('limit all 0.1k');
	assert.match(refusal(s.rules.load(), s.ledger, 'follow-up', 'b') ?? '', /all models together/);
	assert.match(await s.run('limit'), /Limit of a: 200 of 200 today\nLimit of all together: 200 of 100 today/);
	await s.run('limit all none');
	assert.equal(refusal(s.rules.load(), s.ledger, 'work', 'b'), undefined);
	// A damaged file does not take the limits away.
	writeFileSync(path.join(s.dir, 'rules.json'), '{');
	assert.ok(refusal(s.rules.load(), s.ledger, 'work', 'a'));
});

test('extra calls are switched one by one', async () => {
	const s = await setup();
	await s.run('extra router off');
	assert.match(refusal(s.rules.load(), s.ledger, 'router', 'a') ?? '', /switched off/);
	assert.equal(refusal(s.rules.load(), s.ledger, 'auto', 'a'), undefined);
	assert.match(await s.run('extra'), /router {2}off/);
	await assert.rejects(s.run('extra all off'), /Usage/);
});

test('an assistant changes limits and switches only with the user\'s yes', async () => {
	const s = await setup();
	await assert.rejects(s.run('limit a none', {caller: 'claude'}), /Only the user/);
	await assert.rejects(s.run('extra auto on', {caller: 'claude', yes: false}), /did not agree/);
	await s.run('limit a 1m', {caller: 'claude', yes: true});
	assert.equal(s.asked.length, 2);
	assert.equal(s.rules.load().limits['a'], 1_000_000);
});

test('numbers of tokens', () => {
	assert.deepEqual(['500', '500k', '1.5m', '2M', '0', '-1', '1kk', '', 'x'].map(readTokens), [500, 500_000, 1_500_000, 2_000_000, 0, undefined, undefined, undefined, undefined]);
});

test('the module listens to the chats and answers for them until it is unloaded', async () => {
	const dataDir = mkdtempSync(path.join(tmpdir(), 'usage-'));
	let dispose = (): void => undefined;
	const [command] = await plugin({dataDir, onDispose: (cb: () => void) => void (dispose = cb)} as unknown as PluginHost);
	await command!.run(['limit', 'a', '100'], {print: () => undefined} as unknown as CommandContext);
	assert.equal(usageRefusal('work', 'a'), undefined);
	noteUsage(note());
	assert.match(usageRefusal('work', 'a') ?? '', /used up/);
	dispose();
	assert.equal(usageRefusal('work', 'a'), undefined);
});
