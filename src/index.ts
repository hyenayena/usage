import path from 'node:path';
import type {ModulePlugin} from '../../../src/api.js';
import {createCommand} from './commands.js';
import {bindToChat, onUsage, setUsageGate, workFrom} from './deps/chat.js';
import {noopLog} from './deps/host.js';
import {openLedger} from './ledger.js';
import {createRules, refusal} from './rules.js';

const plugin: ModulePlugin = async host => {
	const log = host.log ?? noopLog;
	const ledger = await openLedger(path.join(host.dataDir, 'months'), log);
	const rules = createRules(host.dataDir, log);
	bindToChat('usage show');
	const offs = [onUsage(note => ledger.add(note)), setUsageGate((what, provider) => refusal(rules.load(), ledger, what, provider))];
	host.onDispose?.(() => offs.forEach(off => off()));
	return [createCommand({ledger, rules, place: ctx => workFrom(ctx)})];
};

export default plugin;
