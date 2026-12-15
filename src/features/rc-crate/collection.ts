// SPDX-License-Identifier: AGPL-3.0-only
// Read-only collection queries, shared with the native command.
import { CARDS, TIERS, type Tier } from './engine.ts';

export const PAGE_SIZE = 12;
export const FAMILIES = Object.freeze([...new Set(CARDS.map((c) => c.set))]);
export type CollectionFilter = { family?: string; tier?: Tier; scope?: 'owned' | 'missing' | 'all'; page?: number };

export function collectionPage(copies: Readonly<Record<string, number>>, filter: CollectionFilter = {}) {
	const scope = filter.scope ?? 'owned';
	if (!['owned', 'missing', 'all'].includes(scope)) throw Error('Invalid collection scope');
	if (filter.family !== undefined && !FAMILIES.includes(filter.family)) throw Error('Invalid collection family');
	if (filter.tier !== undefined && !TIERS.includes(filter.tier)) throw Error('Invalid collection rarity');
	const pool = CARDS.filter(
		(c) => (!filter.family || c.set === filter.family) && (!filter.tier || c.tier === filter.tier),
	);
	const owned = pool.filter((c) => (copies[c.id] ?? 0) > 0);
	const items = pool
		.filter((c) => scope === 'all' || (copies[c.id] ?? 0) > 0 === (scope === 'owned'))
		.toSorted((a, b) => a.name.localeCompare(b.name, 'en') || a.id - b.id);
	const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
	const requested = filter.page ?? 1;
	if (!Number.isSafeInteger(requested) || requested < 1) throw Error('Invalid collection page');
	const page = Math.min(requested, pages);
	return {
		scope,
		page,
		pages,
		total: items.length,
		owned: owned.length,
		possible: pool.length,
		copies: owned.reduce((sum, c) => sum + (copies[c.id] ?? 0), 0),
		items: items
			.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
			.map((card) => ({ card, copies: copies[card.id] ?? 0 })),
	};
}
