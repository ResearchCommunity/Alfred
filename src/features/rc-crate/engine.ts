// SPDX-License-Identifier: AGPL-3.0-only
import { randomInt } from 'node:crypto';
import { CATALOG, TIER_WEIGHTS, drawFromBins } from './catalog.ts';

export const TIERS = ['common', 'uncommon', 'rare', 'epic', 'legendary'] as const;
export type Tier = (typeof TIERS)[number];
export interface Card {
	readonly id: number;
	readonly name: string;
	readonly set: string;
	readonly tier: Tier;
	readonly weight: 1;
}
export interface Roll {
	readonly id: number;
	readonly name: string;
	readonly tier: Tier;
}
export type Wheel = readonly {
	readonly tier: Tier;
	readonly weight: number;
	readonly outcomes: readonly Card[];
}[];

const catalog = CATALOG.map((c): Card => {
	const tier = TIERS[c.tier];
	if (!tier) throw new Error('Invalid catalog tier');
	return Object.freeze({ id: c.id, name: c.name, set: c.set, tier, weight: 1 });
});
export const CARDS: readonly Card[] = Object.freeze(catalog);
export const DEFAULT_WHEEL: Wheel = Object.freeze(
	TIERS.map((tier, i) =>
		Object.freeze({
			tier,
			weight: TIER_WEIGHTS[i]!,
			outcomes: Object.freeze(CARDS.filter((c) => c.tier === tier)),
		}),
	),
);
const bins = DEFAULT_WHEEL.map((t) => t.outcomes);

/** Server-selected outcome. Use crypto.randomInt in production; inject integers for deterministic tests.
 * No rendering, I/O, wallet, inventory, or Discord state is touched by the draw.
 */
export function drawCrate(pick: (max: number) => number = (max) => randomInt(max)): Card {
	return drawFromBins<Card>(bins, pick);
}
export function findCard(id: number): Card | undefined {
	return CARDS.find((c) => c.id === id);
}
