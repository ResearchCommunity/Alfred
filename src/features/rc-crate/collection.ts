// SPDX-License-Identifier: AGPL-3.0-only
// Read-only collection queries behind /crate collection: the overview and the binder pages.
import { CARDS, TIERS, type Card, type Tier } from './engine.ts';

export const COLUMNS = 3;
export const ROWS = 3;
/** Slots on one binder page */
export const PAGE_SLOTS = COLUMNS * ROWS;

export const FAMILIES: readonly string[] = Object.freeze([...new Set(CARDS.map((card) => card.set))]);

type Copies = Readonly<Record<string, number>>;
const copiesOf = (copies: Copies, card: Card) => copies[card.id] ?? 0;

export interface Progress {
	owned: number;
	possible: number;
}

export interface Overview extends Progress {
	/** Every copy held, duplicates included */
	copies: number;
	families: Array<Progress & { name: string }>;
	tiers: Array<Progress & { tier: Tier }>;
}

export function overview(copies: Copies): Overview {
	const progress = (pool: readonly Card[]): Progress => ({
		owned: pool.filter((card) => copiesOf(copies, card) > 0).length,
		possible: pool.length,
	});
	return {
		...progress(CARDS),
		copies: CARDS.reduce((sum, card) => sum + copiesOf(copies, card), 0),
		families: FAMILIES.map((name) => Object.assign(progress(CARDS.filter((card) => card.set === name)), { name })),
		tiers: TIERS.map((tier) => Object.assign(progress(CARDS.filter((card) => card.tier === tier)), { tier })),
	};
}

export interface BinderPage extends Progress {
	family: string;
	familyIndex: number;
	page: number;
	pages: number;
	/** In collector-number order; `copies` is 0 for a card that isn't collected yet */
	slots: Array<{ card: Card; copies: number }>;
}

/** One page of a family's binder. An out-of-range page is clamped rather than rejected */
export function binderPage(copies: Copies, familyIndex: number, page: number): BinderPage {
	const family = FAMILIES[familyIndex];
	if (family === undefined) throw new RangeError('Unknown family');
	const pool = CARDS.filter((card) => card.set === family).toSorted((a, b) => a.id - b.id);
	const pages = Math.max(1, Math.ceil(pool.length / PAGE_SLOTS));
	const current = Math.min(Math.max(1, Math.trunc(page) || 1), pages);
	return {
		family,
		familyIndex,
		page: current,
		pages,
		owned: pool.filter((card) => copiesOf(copies, card) > 0).length,
		possible: pool.length,
		slots: pool
			.slice((current - 1) * PAGE_SLOTS, current * PAGE_SLOTS)
			.map((card) => ({ card, copies: copiesOf(copies, card) })),
	};
}
