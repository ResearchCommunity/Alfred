import { afterEach, describe, expect, it } from 'vitest';
import clearUrlsData from '../../src/features/link-cleaner/data/clearurls.json' with { type: 'json' };
import { DEFAULT_ALIASES, DEFAULT_LISTS } from '../../src/features/link-cleaner/defaults.ts';
import { ListUpdater } from '../../src/features/link-cleaner/lists.ts';
import { bundledRuleSet, cleanUrl, setRuleSet } from '../../src/features/link-cleaner/rules.ts';
import { useTestDatabase } from './helpers.ts';

const [CLEARURLS, ADGUARD, DANDELION] = DEFAULT_LISTS.map((list) => list.url);
const config = { lists: DEFAULT_LISTS, aliases: DEFAULT_ALIASES };
const silent = { info: () => undefined, warn: () => undefined };

/** Ten-plus rules, so a first download clears the minimum */
const adblockList = (param: string) =>
	[`||instagram.com^$removeparam=${param}`, ...Array.from({ length: 12 }, (_, i) => `$removeparam=filler${i}`)].join(
		'\n',
	);

type Reply = string | Error | { status: number };
const stubFetch =
	(replies: Record<string, Reply>): typeof fetch =>
	async (input: string | URL | Request) => {
		const url = input instanceof Request ? input.url : input.toString();
		const reply = replies[url] ?? new Error('unreachable');
		if (reply instanceof Error) throw reply;
		if (typeof reply === 'string') return new Response(reply);
		return new Response('', { status: reply.status });
	};

const good: Record<string, Reply> = {
	[CLEARURLS ?? '']: JSON.stringify(clearUrlsData),
	[ADGUARD ?? '']: adblockList('igsi'),
	[DANDELION ?? '']: adblockList('ndid'),
};

describe('link cleaner rule lists', () => {
	const db = useTestDatabase();
	afterEach(async () => {
		setRuleSet(bundledRuleSet());
		await db().collection('link_cleaner_lists').deleteMany({});
	});

	it('downloads, stores and applies every list', async () => {
		const updater = new ListUpdater(db(), config, silent, stubFetch(good));
		await updater.refresh();
		expect(Object.keys(updater.ruleCounts())).toHaveLength(3);
		expect(cleanUrl('https://www.instagram.com/p/x/?igsi=1&ndid=2&utm_source=a')).toBe(
			'https://www.instagram.com/p/x/',
		);
		expect(await db().collection('link_cleaner_lists').countDocuments()).toBe(3);
	});

	it('keeps the last good copy when a download is an error page, fails, or shrinks to nothing', async () => {
		const updater = new ListUpdater(db(), config, silent, stubFetch(good));
		await updater.refresh();
		const before = updater.ruleCounts();

		const broken = new ListUpdater(db(), config, silent, stubFetch(good));
		await broken.loadStored();
		Object.assign(broken, {
			fetchImpl: stubFetch({
				[CLEARURLS ?? '']: new Error('offline'),
				// 200 with an HTML page: parses to no rules
				[ADGUARD ?? '']: '<html>Error</html>',
				[DANDELION ?? '']: { status: 503 },
			}),
		});
		await broken.refresh();
		expect(broken.ruleCounts()).toEqual(before);
		expect(cleanUrl('https://www.instagram.com/p/x/?igsi=1&ndid=2')).toBe('https://www.instagram.com/p/x/');
	});

	it('starts from the stored copies when the internet is gone after a restart', async () => {
		await new ListUpdater(db(), config, silent, stubFetch(good)).refresh();
		setRuleSet(bundledRuleSet());

		const restarted = new ListUpdater(db(), config, silent, stubFetch({}));
		await restarted.loadStored();
		await restarted.refresh();
		expect(cleanUrl('https://www.instagram.com/p/x/?igsi=1')).toBe('https://www.instagram.com/p/x/');
	});

	it('falls back to the bundled snapshot with nothing stored and nothing reachable', async () => {
		const updater = new ListUpdater(db(), config, silent, stubFetch({}));
		await updater.loadStored();
		await updater.refresh();
		expect(updater.ruleCounts()).toEqual({});
		expect(cleanUrl('https://example.com/?utm_source=a&id=1')).toBe('https://example.com/?id=1');
		// the aliases from the config still apply
		expect(cleanUrl('https://fxinstagram.com/p/?igsh=1')).toBe('https://fxinstagram.com/p/');
	});

	it('stops using a list once it is removed from the config', async () => {
		await new ListUpdater(db(), config, silent, stubFetch(good)).refresh();
		const without = new ListUpdater(db(), { ...config, lists: DEFAULT_LISTS.slice(0, 2) }, silent, stubFetch({}));
		await without.loadStored();
		expect(Object.keys(without.ruleCounts())).toEqual(['ClearURLs', 'AdGuard URL Tracking']);
		expect(cleanUrl('https://www.instagram.com/p/x/?ndid=2')).toBe('https://www.instagram.com/p/x/?ndid=2');
	});
});
