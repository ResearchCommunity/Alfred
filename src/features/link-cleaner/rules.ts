import { z } from 'zod';
import { type AdblockIndex, type AdblockList, applyAdblock, indexAdblock } from './adblock.ts';
import clearUrlsData from './data/clearurls.json' with { type: 'json' };
import { DEFAULT_ALIASES } from './defaults.ts';
import { removePairs, safeDecode } from './query.ts';

/**
 * Re-implementation of the ClearURLs algorithm, followed by the adblock `$removeparam` rules
 * (adblock.ts). Pure and synchronous, so it can be tested without Discord. The rules in use are
 * one immutable RuleSet, swapped whole when the lists are refreshed (lists.ts).
 */

const ProviderSchema = z.object({
	urlPattern: z.string(),
	completeProvider: z.boolean().default(false),
	rules: z.array(z.string()).default([]),
	referralMarketing: z.array(z.string()).default([]),
	rawRules: z.array(z.string()).default([]),
	exceptions: z.array(z.string()).default([]),
	redirections: z.array(z.string()).default([]),
});

type RawProvider = z.input<typeof ProviderSchema>;

export interface Provider {
	name: string;
	urlPattern: RegExp;
	exceptions: RegExp[];
	redirections: RegExp[];
	rawRules: RegExp[];
	/** All removable query/fragment keys combined into one anchored pattern, or null */
	params: RegExp | null;
}

/**
 * Additions that ClearURLs doesn't (yet) cover. Carried over from the old bot.
 */
const EXTRA_PROVIDERS: Record<string, RawProvider> = {
	'alfred:youtube': {
		urlPattern: String.raw`^https?:\/\/(?:[a-z0-9-]+\.)*?(youtube\.com|youtu\.be)`,
		rules: ['is'],
	},
	// Instagram's newer share links carry the sharer's ID here, next to ClearURLs' igsh/igshid
	'alfred:instagram': {
		urlPattern: String.raw`^https?:\/\/(?:[a-z0-9-]+\.)*?instagram\.com`,
		rules: ['fqnt'],
	},
};

function compile(name: string, raw: RawProvider): Provider | null {
	const provider = ProviderSchema.parse(raw);
	// "Complete providers" are ad/tracking domains ClearURLs blocks outright.
	// Blocking isn't our job: leave those links alone.
	if (provider.completeProvider) return null;

	const keys = [...provider.rules, ...provider.referralMarketing];
	return {
		name,
		urlPattern: new RegExp(provider.urlPattern, 'i'),
		exceptions: provider.exceptions.map((pattern) => new RegExp(pattern, 'i')),
		redirections: provider.redirections.map((pattern) => new RegExp(pattern, 'i')),
		rawRules: provider.rawRules.map((pattern) => new RegExp(pattern, 'gi')),
		params: keys.length > 0 ? new RegExp(`^(?:${keys.join('|')})$`, 'i') : null,
	};
}

export function compileProviders(providers: Record<string, RawProvider>): Provider[] {
	return Object.entries(providers)
		.map(([name, raw]) => compile(name, raw))
		.filter((provider) => provider !== null);
}

const ClearUrlsSchema = z.object({ providers: z.record(z.string(), z.unknown()) });

/**
 * A downloaded ClearURLs ruleset. Throws if it isn't one at all; a single provider that doesn't
 * compile is skipped rather than costing the whole list.
 */
export function compileClearUrls(data: unknown): Provider[] {
	const { providers } = ClearUrlsSchema.parse(data);
	const compiled: Provider[] = [];
	for (const [name, raw] of Object.entries(providers)) {
		try {
			const provider = compile(name, ProviderSchema.parse(raw));
			if (provider) compiled.push(provider);
		} catch {
			// a provider we can't read; the rest still count
		}
	}
	return compiled;
}

export interface RuleSet {
	providers: Provider[];
	adblock: AdblockIndex;
	/** Mirror host → original host, lowercase */
	aliases: Array<[string, string]>;
}

const EXTRAS = compileProviders(EXTRA_PROVIDERS);

/** Our own extra providers always come on top of whatever the lists say */
export function buildRuleSet(clearUrls: Provider[], adblock: AdblockList[], aliases: Record<string, string>): RuleSet {
	return {
		providers: [...clearUrls, ...EXTRAS],
		adblock: indexAdblock(adblock),
		aliases: Object.entries(aliases).map(([mirror, original]) => [mirror.toLowerCase(), original.toLowerCase()]),
	};
}

const BUNDLED_PROVIDERS = compileClearUrls(clearUrlsData);

/** The ClearURLs snapshot that ships with the bot: what's used until (or unless) the lists load */
export function bundledProviders(): Provider[] {
	return BUNDLED_PROVIDERS;
}

export function bundledRuleSet(aliases: Record<string, string> = DEFAULT_ALIASES): RuleSet {
	return buildRuleSet(BUNDLED_PROVIDERS, [], aliases);
}

let active = bundledRuleSet();

export function activeRuleSet(): RuleSet {
	return active;
}

export function setRuleSet(ruleSet: RuleSet): void {
	active = ruleSet;
}

const AUTHORITY = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)/i;

/**
 * The URL rules are matched against: the same URL, or with a mirror host (fxinstagram.com)
 * swapped for its original (instagram.com), so the original's rules apply to it.
 */
function aliased(url: string, aliases: RuleSet['aliases']): string {
	if (aliases.length === 0) return url;
	const match = AUTHORITY.exec(url);
	if (!match) return url;
	const [whole, scheme = '', authority = ''] = match;
	const at = authority.lastIndexOf('@');
	const userinfo = authority.slice(0, at + 1);
	const hostPort = authority.slice(at + 1);
	const port = /:\d*$/.exec(hostPort)?.[0] ?? '';
	const host = hostPort.slice(0, hostPort.length - port.length).toLowerCase();
	for (const [mirror, original] of aliases) {
		if (host !== mirror && !host.endsWith(`.${mirror}`)) continue;
		const mapped = `${host.slice(0, host.length - mirror.length)}${original}`;
		return `${scheme}${userinfo}${mapped}${port}${url.slice(whole.length)}`;
	}
	return url;
}

const MAX_REDIRECT_DEPTH = 5;

export function cleanUrl(url: string, ruleSet: RuleSet = active, depth = 0): string {
	let result = url;

	for (const provider of ruleSet.providers) {
		const match = aliased(result, ruleSet.aliases);
		if (!provider.urlPattern.test(match)) continue;
		if (provider.exceptions.some((exception) => exception.test(match))) continue;

		// Redirect wrappers (google.com/url?q=…, youtube.com/redirect?q=…): unwrap to the real target
		for (const redirection of provider.redirections) {
			const target = redirection.exec(match)?.[1];
			if (target === undefined) continue;
			const decoded = safeDecode(target);
			if (/^https?:\/\//i.test(decoded) && depth < MAX_REDIRECT_DEPTH) {
				return cleanUrl(decoded, ruleSet, depth + 1);
			}
		}

		for (const rawRule of provider.rawRules) result = result.replace(rawRule, '');
		const { params } = provider;
		if (params) result = removePairs(result, (key) => params.test(key) || params.test(safeDecode(key)), true);
	}

	return applyAdblock(result, aliased(result, ruleSet.aliases), ruleSet.adblock);
}
