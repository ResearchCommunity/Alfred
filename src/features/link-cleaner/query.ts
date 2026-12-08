// Editing a URL's query (and fragment) on the raw string rather than through URLSearchParams,
// so everything we keep stays byte-for-byte as the user wrote it.

export function safeDecode(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

/** Decides per `key=value` pair; `key` is the raw key, the caller may also check it decoded */
export type RemovePair = (key: string, pair: string) => boolean;

function filterPairs(pairs: string, remove: RemovePair): string {
	return pairs
		.split('&')
		.filter((pair) => pair !== '' && !remove(pair.split('=', 1)[0] ?? '', pair))
		.join('&');
}

/**
 * Drops the pairs `remove` picks from the query, and from the fragment when `fragment` is set and
 * the fragment looks like `a=b&c=d` (plain anchors stay untouched).
 */
export function removePairs(url: string, remove: RemovePair, fragment: boolean): string {
	const hashIndex = url.indexOf('#');
	const beforeHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
	let hash = hashIndex === -1 ? null : url.slice(hashIndex + 1);

	const queryIndex = beforeHash.indexOf('?');
	const base = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
	const query = queryIndex === -1 ? '' : filterPairs(beforeHash.slice(queryIndex + 1), remove);

	if (fragment && hash?.includes('=')) hash = filterPairs(hash, remove);

	return `${base}${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`;
}
