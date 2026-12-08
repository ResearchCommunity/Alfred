import { removePairs, safeDecode } from './query.ts';

/**
 * The `$removeparam` part of adblock filter lists (AdGuard, uBlock Origin, DandelionSprout).
 * Everything else in those lists (cosmetic filters, scriptlets, blocking, redirects) is ignored,
 * and so is any removeparam rule with an option we don't understand: skipping a rule only lets a
 * tracker through, while misreading one could break the link we repost.
 */

type Param = { kind: 'all' } | { kind: 'name'; name: string } | { kind: 'regex'; re: RegExp };

interface ParamRule {
	/** Tested against the whole URL; null matches any */
	pattern: RegExp | null;
	/** The host a `||host` pattern is anchored to, for indexing; null if it has none or a wildcard */
	patternHost: string | null;
	include: string[];
	exclude: string[];
	denyallow: string[];
	param: Param;
	/** The removeparam value as written, lowercased: what an exception cancels */
	raw: string;
}

export interface AdblockList {
	rules: ParamRule[];
	exceptions: ParamRule[];
	/** Rules and exceptions accepted */
	count: number;
}

export interface AdblockIndex {
	global: ParamRule[];
	byHost: Map<string, ParamRule[]>;
	exceptions: ParamRule[];
}

const DOCUMENT_TYPES = new Set(['doc', 'document']);
const OTHER_TYPES = new Set([
	'xhr',
	'xmlhttprequest',
	'script',
	'image',
	'stylesheet',
	'css',
	'subdocument',
	'frame',
	'ping',
	'media',
	'font',
	'object',
	'other',
	'websocket',
	'popup',
]);

/** Splits options on commas, except inside a `removeparam=/regex/flags` value */
function splitOptions(text: string): string[] | null {
	const options: string[] = [];
	let rest = text;
	while (rest.length > 0) {
		if (/^removeparam=\//i.test(rest)) {
			// The regex ends at the first unescaped `/` that is followed by flags and then a comma or the end
			const start = 'removeparam=/'.length;
			let end = -1;
			for (let i = start; i < rest.length; i++) {
				if (rest[i] === '\\') {
					i++;
					continue;
				}
				if (rest[i] === '/' && /^[a-z]*(?:,|$)/i.test(rest.slice(i + 1))) {
					end = i + 1 + (/^[a-z]*/i.exec(rest.slice(i + 1))?.[0].length ?? 0);
					break;
				}
			}
			if (end === -1) return null;
			options.push(rest.slice(0, end));
			rest = rest.slice(end + 1);
		} else {
			const comma = rest.indexOf(',');
			options.push(comma === -1 ? rest : rest.slice(0, comma));
			rest = comma === -1 ? '' : rest.slice(comma + 1);
		}
	}
	return options;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, String.raw`\$&`);

function patternToRegExp(pattern: string): RegExp | null {
	if (pattern === '' || pattern === '*') return null;
	if (pattern.length > 2 && pattern.startsWith('/') && pattern.endsWith('/')) {
		return new RegExp(pattern.slice(1, -1), 'i');
	}
	let source = '';
	let body = pattern;
	if (body.startsWith('||')) {
		source = String.raw`^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#]*\.)?`;
		body = body.slice(2);
	} else if (body.startsWith('|')) {
		source = '^';
		body = body.slice(1);
	}
	let end = '';
	if (body.endsWith('|')) {
		end = '$';
		body = body.slice(0, -1);
	}
	for (const char of body) {
		source += char === '*' ? '.*' : char === '^' ? String.raw`(?:[^\w.%-]|$)` : escapeRegExp(char);
	}
	return new RegExp(source + end, 'i');
}

function patternHost(pattern: string): string | null {
	if (!pattern.startsWith('||')) return null;
	const host = /^[^/^|$?:]*/.exec(pattern.slice(2))?.[0].toLowerCase() ?? '';
	return host === '' || host.includes('*') ? null : host;
}

function parseParam(value: string | null): Param | null {
	if (value === null || value === '') return { kind: 'all' };
	if (value.startsWith('~')) return null;
	const regex = /^\/(.*)\/([a-z]*)$/is.exec(value);
	if (regex) {
		const [, source = '', flags = ''] = regex;
		if (!/^i?$/.test(flags)) return null;
		try {
			return { kind: 'regex', re: new RegExp(source, flags) };
		} catch {
			return null;
		}
	}
	return { kind: 'name', name: value.toLowerCase() };
}

function parseLine(line: string): { rule: ParamRule; exception: boolean } | null {
	const exception = line.startsWith('@@');
	const text = exception ? line.slice(2) : line;

	// The options start at the first `$` whose remainder holds a removeparam option. Trying them in
	// order handles a `$` inside a regex pattern like `/foo$/$removeparam=x`.
	for (let at = text.indexOf('$'); at !== -1; at = text.indexOf('$', at + 1)) {
		const options = splitOptions(text.slice(at + 1));
		if (!options?.some((option) => /^removeparam(?:=|$)/i.test(option))) continue;
		const rule = buildRule(text.slice(0, at), options, exception);
		return rule && { rule, exception };
	}
	return null;
}

function buildRule(pattern: string, options: string[], exception: boolean): ParamRule | null {
	let value: string | null = null;
	const include: string[] = [];
	const exclude: string[] = [];
	const denyallow: string[] = [];
	let types = 0;
	let documentType = false;

	for (const option of options) {
		const eq = option.indexOf('=');
		const name = (eq === -1 ? option : option.slice(0, eq)).toLowerCase();
		const arg = eq === -1 ? null : option.slice(eq + 1);
		if (name === 'removeparam') {
			value = arg;
		} else if (name === 'domain' || name === 'from') {
			for (const entry of (arg ?? '').toLowerCase().split('|')) {
				if (entry === '' || entry.startsWith('/') || entry.startsWith('~/')) return null;
				if (entry.startsWith('~')) exclude.push(entry.slice(1));
				else include.push(entry);
			}
		} else if (name === 'denyallow') {
			denyallow.push(...(arg ?? '').toLowerCase().split('|').filter(Boolean));
		} else if (DOCUMENT_TYPES.has(name)) {
			types++;
			documentType = true;
		} else if (OTHER_TYPES.has(name)) {
			types++;
		} else if (name.startsWith('~') && (OTHER_TYPES.has(name.slice(1)) || DOCUMENT_TYPES.has(name.slice(1)))) {
			// Negated types: "not for xhr" still covers documents, "not for documents" doesn't
			if (DOCUMENT_TYPES.has(name.slice(1))) return null;
		} else {
			return null;
		}
	}
	// Only for other request types: a posted link is a document
	if (types > 0 && !documentType) return null;

	const param = parseParam(value);
	if (!param) return null;
	let compiled: RegExp | null;
	try {
		compiled = patternToRegExp(pattern);
	} catch {
		return null;
	}
	// Removing every parameter everywhere would wreck links; only allow it scoped to some site
	if (param.kind === 'all' && !exception && compiled === null && include.length === 0) return null;

	return {
		pattern: compiled,
		patternHost: patternHost(pattern),
		include,
		exclude,
		denyallow,
		param,
		raw: (value ?? '').toLowerCase(),
	};
}

export function parseAdblock(text: string): AdblockList {
	const rules: ParamRule[] = [];
	const exceptions: ParamRule[] = [];
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line === '' || line.startsWith('!') || line.startsWith('[') || !/removeparam/i.test(line)) continue;
		const parsed = parseLine(line);
		if (!parsed) continue;
		(parsed.exception ? exceptions : rules).push(parsed.rule);
	}
	return { rules, exceptions, count: rules.length + exceptions.length };
}

/**
 * Where a rule is filed, so a link only checks rules that could apply to it: the host its pattern
 * is anchored to, or else every `domain=` include (it applies only where one matches). Empty: global.
 */
function indexKeys(rule: ParamRule): string[] {
	if (rule.patternHost) return [rule.patternHost];
	return rule.include;
}

export function indexAdblock(lists: AdblockList[]): AdblockIndex {
	const index: AdblockIndex = { global: [], byHost: new Map(), exceptions: [] };
	for (const list of lists) {
		for (const rule of list.rules) {
			const keys = indexKeys(rule);
			if (keys.length === 0) index.global.push(rule);
			for (const key of keys) {
				const bucket = index.byHost.get(key);
				if (bucket) bucket.push(rule);
				else index.byHost.set(key, [rule]);
			}
		}
		index.exceptions.push(...list.exceptions);
	}
	return index;
}

/** `name.*` matches `name.<any tld>`, with or without subdomains; anything else matches itself and subdomains */
function hostMatches(host: string, entry: string): boolean {
	if (entry.endsWith('.*')) {
		const name = entry.slice(0, -2);
		return host.startsWith(`${name}.`) || host.includes(`.${name}.`);
	}
	return host === entry || host.endsWith(`.${entry}`);
}

/** Every key a rule for this host could be filed under */
function lookupKeys(host: string): string[] {
	const labels = host.split('.');
	const keys: string[] = [];
	for (let i = 0; i < labels.length; i++) {
		keys.push(labels.slice(i).join('.'));
		if (i < labels.length - 1) keys.push(`${labels[i]}.*`);
	}
	return keys;
}

function applies(rule: ParamRule, url: string, host: string): boolean {
	if (rule.pattern && !rule.pattern.test(url)) return false;
	if (rule.include.length > 0 && !rule.include.some((entry) => hostMatches(host, entry))) return false;
	if (rule.exclude.some((entry) => hostMatches(host, entry))) return false;
	if (rule.denyallow.some((entry) => hostMatches(host, entry))) return false;
	return true;
}

function removes(param: Param, key: string, pair: string): boolean {
	if (param.kind === 'all') return true;
	if (param.kind === 'name') return key.toLowerCase() === param.name || safeDecode(key).toLowerCase() === param.name;
	return param.re.test(pair) || param.re.test(safeDecode(pair));
}

/**
 * Removes the query parameters the rules pick from `url`. Rules are matched against `matchUrl`
 * (the same URL, or the one a domain alias maps it to). Only the query: removeparam doesn't touch fragments.
 */
export function applyAdblock(url: string, matchUrl: string, index: AdblockIndex): string {
	if (!url.includes('?')) return url;
	let host: string;
	try {
		host = new URL(matchUrl).hostname.toLowerCase();
	} catch {
		return url;
	}

	const candidates = new Set(index.global);
	for (const key of lookupKeys(host)) for (const rule of index.byHost.get(key) ?? []) candidates.add(rule);
	const active = [...candidates].filter((rule) => applies(rule, matchUrl, host));
	if (active.length === 0) return url;

	const exceptions = index.exceptions.filter((rule) => applies(rule, matchUrl, host));
	if (exceptions.some((rule) => rule.param.kind === 'all')) return url;
	const cancelled = new Set(exceptions.map((rule) => rule.raw));
	const params = active.filter((rule) => !cancelled.has(rule.raw)).map((rule) => rule.param);
	if (params.length === 0) return url;

	return removePairs(url, (key, pair) => params.some((param) => removes(param, key, pair)), false);
}
