import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { CARDS, TIERS, type Card } from '../../src/features/rc-crate/engine.ts';
import { RARITY_STYLE } from '../../src/features/rc-crate/rarity-style.ts';
import { renderRewardCard, rewardSvg } from '../../src/features/rc-crate/reward-card.ts';

/** The first card of every rarity and of every family, so each frame and tint is drawn at least once */
const samples = [
	...new Map(
		[
			...TIERS.map((tier) => CARDS.find((card) => card.tier === tier)),
			...[...new Set(CARDS.map((card) => card.set))].map((set) => CARDS.find((card) => card.set === set)),
		]
			.filter((card): card is Card => card !== undefined)
			.map((card) => [card.id, card]),
	).values(),
];

describe('RC Crate reward card', () => {
	it('lays out every card with its rarity and no broken numbers', () => {
		const broken = CARDS.filter((card) => {
			const svg = rewardSvg(card);
			return !svg.includes(RARITY_STYLE[card.tier].label) || /NaN|undefined/.test(svg);
		}).map((card) => card.name);
		expect(broken).toEqual([]);
	});

	it('draws a 5:7 portrait for every rarity and family, glinting on epic and legendary', async () => {
		const rendered = await Promise.all(
			samples.map(async (card) => {
				const { name, data } = await renderRewardCard(card);
				const { format, width, height, pages = 1 } = await sharp(data).metadata();
				const glints = card.tier === 'epic' || card.tier === 'legendary';
				const expected = glints ? { name: 'card.webp', format: 'webp' } : { name: 'card.png', format: 'png' };
				const ok =
					name === expected.name &&
					format === expected.format &&
					pages > 1 === glints &&
					Math.abs(width / height - 5 / 7) < 0.001;
				return { card: card.name, ok };
			}),
		);
		expect(rendered.length).toBeGreaterThanOrEqual(TIERS.length);
		expect(rendered.filter((image) => !image.ok)).toEqual([]);
	});

	it('escapes names and families, and still draws a card that has no structure', () => {
		const svg = rewardSvg({ id: 999_999, name: 'A & <B>', set: 'Amphetamines & related', tier: 'epic', weight: 1 });
		expect(svg).toContain('A &amp; &lt;B&gt;');
		expect(svg).toContain('Amphetamines &amp; related');
		expect(svg).not.toContain('g/mol');
	});
});
