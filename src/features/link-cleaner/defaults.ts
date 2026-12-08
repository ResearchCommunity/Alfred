// Defaults for the link cleaner's config. Imported by lib/config.ts, so it must not import it.

export const LIST_FORMATS = ['clearurls', 'adblock'] as const;
export type ListFormat = (typeof LIST_FORMATS)[number];

export interface ListSource {
	name: string;
	format: ListFormat;
	url: string;
}

export const DEFAULT_LISTS: ListSource[] = [
	{ name: 'ClearURLs', format: 'clearurls', url: 'https://rules2.clearurls.xyz/data.minify.json' },
	{
		name: 'AdGuard URL Tracking',
		format: 'adblock',
		url: 'https://filters.adtidy.org/extension/ublock/filters/17.txt',
	},
	{
		name: 'DandelionSprout Legitimate URL Shortener',
		format: 'adblock',
		url: 'https://raw.githubusercontent.com/DandelionSprout/adfilt/master/LegitimateURLShortener.txt',
	},
];

/** Mirror domain → the original whose rules it gets */
export const DEFAULT_ALIASES: Record<string, string> = { 'fxinstagram.com': 'instagram.com' };
