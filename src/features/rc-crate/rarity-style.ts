// SPDX-License-Identifier: AGPL-3.0-only
import type { Tier } from './engine.ts';

export const RARITY_STYLE: Readonly<Record<Tier, { readonly label: string; readonly color: string }>> = {
	common: { label: 'COMMON', color: '#8b98ad' },
	uncommon: { label: 'UNCOMMON', color: '#4f8cff' },
	rare: { label: 'RARE', color: '#b45cff' },
	epic: { label: 'EPIC', color: '#ff6abe' },
	legendary: { label: '✦ LEGENDARY', color: '#f7d04a' },
};
export function rarityAccent(tier: Tier): number {
	return Number.parseInt(RARITY_STYLE[tier].color.slice(1), 16);
}
