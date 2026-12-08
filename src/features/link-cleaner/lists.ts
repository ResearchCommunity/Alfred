import type { Db } from 'mongodb';
import type { Logger } from 'pino';
import type { LinkCleanerConfig } from '../../lib/config.ts';
import { type AdblockList, parseAdblock } from './adblock.ts';
import type { ListSource } from './defaults.ts';
import { loadStoredLists, saveList } from './repository.ts';
import { buildRuleSet, bundledProviders, compileClearUrls, type Provider, setRuleSet } from './rules.ts';

// Keeps the link cleaner's rule lists current: downloads each configured list, keeps it only if it
// looks sound, stores the good copy, and swaps in a fresh RuleSet. A list that fails just keeps
// its last good copy, so one broken download never weakens or breaks the cleaner.

const TIMEOUT_MS = 30_000;
const USER_AGENT = 'Alfred link cleaner';
/** A first download needs at least this many rules to count as a real list */
const MIN_RULES = 10;

type Compiled = { format: 'clearurls'; providers: Provider[] } | { format: 'adblock'; list: AdblockList };

const ruleCount = (compiled: Compiled) =>
	compiled.format === 'clearurls' ? compiled.providers.length : compiled.list.count;

function compileList(source: ListSource, body: string): Compiled {
	return source.format === 'clearurls'
		? { format: 'clearurls', providers: compileClearUrls(JSON.parse(body)) }
		: { format: 'adblock', list: parseAdblock(body) };
}

export class ListUpdater {
	private readonly compiled = new Map<string, Compiled>();

	public constructor(
		private readonly db: Db,
		private readonly config: Pick<LinkCleanerConfig, 'lists' | 'aliases'>,
		private readonly logger: Pick<Logger, 'info' | 'warn'>,
		private readonly fetchImpl: typeof fetch = fetch,
	) {}

	/** Compiles the stored copies of the configured lists, then swaps in the rule set */
	public async loadStored(): Promise<void> {
		const stored = await loadStoredLists(this.db);
		for (const source of this.config.lists) {
			const copy = stored.find((list) => list.name === source.name);
			if (!copy) continue;
			try {
				this.compiled.set(source.name, compileList(source, copy.body));
			} catch (error) {
				this.logger.warn({ err: error, list: source.name }, 'Stored rule list no longer compiles; skipping it');
			}
		}
		this.apply();
	}

	/** Downloads every configured list; each one that comes back sound replaces its old copy */
	public async refresh(now = new Date()): Promise<void> {
		await Promise.all(this.config.lists.map((source) => this.refreshOne(source, now)));
		this.apply();
		this.logger.info({ rules: this.ruleCounts() }, 'Link cleaner rule lists refreshed');
	}

	/** Rules per list currently in use */
	public ruleCounts(): Record<string, number> {
		return Object.fromEntries([...this.compiled].map(([name, compiled]) => [name, ruleCount(compiled)]));
	}

	private async refreshOne(source: ListSource, now: Date): Promise<void> {
		try {
			const response = await this.fetchImpl(source.url, {
				headers: { 'User-Agent': USER_AGENT },
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const body = await response.text();
			const compiled = compileList(source, body);

			// A list that suddenly shrinks to a fraction of itself is broken, not edited
			const previous = this.compiled.get(source.name);
			const needed = Math.max(MIN_RULES, previous ? Math.ceil(ruleCount(previous) / 2) : 0);
			if (ruleCount(compiled) < needed) {
				throw new Error(`only ${ruleCount(compiled)} rules, expected at least ${needed}`);
			}

			await saveList(this.db, source.name, body, now);
			this.compiled.set(source.name, compiled);
		} catch (error) {
			this.logger.warn(
				{ err: error, list: source.name },
				'Rule list download unusable; keeping the last good copy',
			);
		}
	}

	private apply(): void {
		const providers: Provider[] = [];
		const adblock: AdblockList[] = [];
		for (const source of this.config.lists) {
			const compiled = this.compiled.get(source.name);
			if (compiled?.format === 'clearurls') providers.push(...compiled.providers);
			else if (compiled?.format === 'adblock') adblock.push(compiled.list);
		}
		// No ClearURLs-style list loaded yet (first start without internet): the bundled snapshot fills in
		const hasClearUrls = this.config.lists.some(
			(source) => source.format === 'clearurls' && this.compiled.has(source.name),
		);
		setRuleSet(buildRuleSet(hasClearUrls ? providers : bundledProviders(), adblock, this.config.aliases));
	}
}
