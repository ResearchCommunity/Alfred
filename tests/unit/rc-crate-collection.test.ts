import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { renderBinderPage, SHEET_W, sheetHeight } from '../../src/features/rc-crate/binder.ts';
import { binderPage, COLUMNS, FAMILIES, overview, PAGE_SLOTS } from '../../src/features/rc-crate/collection.ts';
import {
	binderPost,
	isCollectionId,
	overviewPost,
	parseCollectionAction,
} from '../../src/features/rc-crate/collection-view.ts';
import { CARDS } from '../../src/features/rc-crate/engine.ts';

interface Json {
	type: number;
	custom_id?: string;
	label?: string;
	disabled?: boolean;
	content?: string;
	options?: unknown[];
	components?: Json[];
}
const flatten = (node: Json): Json[] => [node, ...(node.components ?? []).flatMap(flatten)];
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && 'type' in value;
const partsOf = (post: { components: Array<{ toJSON(): unknown }> }) =>
	post.components.flatMap((component) => {
		const json = component.toJSON();
		return isJson(json) ? flatten(json) : [];
	});
const TEXT = 10;
const BUTTON = 2;
const SELECT = 3;

const firstOf = (tier: string) => {
	const card = CARDS.find((c) => c.tier === tier);
	if (!card) throw new Error(`no ${tier} card`);
	return card;
};

describe('RC Crate collection data', () => {
	it('summarises progress per family and rarity', () => {
		const [legendary, epic, common] = [firstOf('legendary'), firstOf('epic'), firstOf('common')];
		const view = overview({ [legendary.id]: 2, [epic.id]: 1, [common.id]: 3 });
		expect(view.owned).toBe(3);
		expect(view.possible).toBe(CARDS.length);
		expect(view.copies).toBe(6);
		expect(view.families.reduce((sum, family) => sum + family.owned, 0)).toBe(3);
		expect(view.tiers.map((tier) => tier.owned)).toEqual([1, 0, 0, 1, 1]);
	});

	it('cuts every family into pages that together hold each of its cards once, in collector order', () => {
		const problems = FAMILIES.flatMap((family, index) => {
			const first = binderPage({}, index, 1);
			const ids = Array.from({ length: first.pages }, (_, page) =>
				binderPage({}, index, page + 1).slots.map(({ card }) => card.id),
			).flat();
			const expected = CARDS.filter((card) => card.set === family).map((card) => card.id);
			const fits = first.slots.length <= PAGE_SLOTS && first.pages === Math.ceil(expected.length / PAGE_SLOTS);
			return fits && JSON.stringify(ids) === JSON.stringify(expected.toSorted((a, b) => a - b)) ? [] : [family];
		});
		expect(problems).toEqual([]);
	});

	it('clamps odd page numbers and rejects an unknown family', () => {
		const last = binderPage({}, 0, 1).pages;
		expect([0, -3, Number.NaN, 1.9].map((page) => binderPage({}, 0, page).page)).toEqual([1, 1, 1, 1]);
		expect([999, Number.POSITIVE_INFINITY].map((page) => binderPage({}, 0, page).page)).toEqual([last, last]);
		expect(() => binderPage({}, FAMILIES.length, 1)).toThrow('Unknown family');
	});
});

describe('RC Crate collection messages', () => {
	it('only reads its own custom IDs, and refuses malformed ones', () => {
		expect(isCollectionId('rcc:o')).toBe(true);
		expect(isCollectionId('onboarding:accept')).toBe(false);
		expect(parseCollectionAction('rcc:o')).toEqual({ view: 'overview' });
		expect(parseCollectionAction('rcc:f:3:2')).toEqual({ view: 'binder', family: 3, page: 2 });
		expect(parseCollectionAction('rcc:s', ['4'])).toEqual({ view: 'binder', family: 4, page: 1 });
		const refused = [
			parseCollectionAction('rcc:s'),
			parseCollectionAction('rcc:s', ['x']),
			parseCollectionAction('rcc:s', [String(FAMILIES.length)]),
			parseCollectionAction(`rcc:f:${FAMILIES.length}:1`),
			parseCollectionAction('rcc:f:1:x'),
			parseCollectionAction('rcc:page'),
			parseCollectionAction('other'),
		];
		expect(refused).toEqual(Array.from({ length: refused.length }, () => null));
	});

	it('builds an overview that fits Discord and offers every family', () => {
		const post = overviewPost({ [firstOf('legendary').id]: 2 });
		const parts = partsOf(post);
		const menu = parts.find((part) => part.type === SELECT);
		expect(post.files).toEqual([]);
		expect(parts.length).toBeLessThanOrEqual(40);
		expect(
			parts
				.filter((part) => part.type === TEXT)
				.map((part) => part.content ?? '')
				.join('').length,
		).toBeLessThan(4000);
		expect(menu?.options).toHaveLength(FAMILIES.length);
		expect(parts.some((part) => part.content?.includes('Nothing collected yet'))).toBe(false);
		expect(partsOf(overviewPost({})).some((part) => part.content?.includes('Nothing collected yet'))).toBe(true);
	});

	it('builds binder pages whose buttons lead to the neighbouring pages', async () => {
		const middle = await binderPost({}, 0, 2);
		const buttons = partsOf(middle).filter((part) => part.type === BUTTON);
		const [previous, indicator, next, back] = buttons;
		expect(middle.files).toHaveLength(1);
		expect(partsOf(middle).length).toBeLessThanOrEqual(40);
		expect(buttons.map((button) => Boolean(button.disabled))).toEqual([false, true, false, false]);
		expect(indicator?.label).toBe(`2 / ${binderPage({}, 0, 1).pages}`);
		expect(parseCollectionAction(previous?.custom_id ?? '')).toEqual({ view: 'binder', family: 0, page: 1 });
		expect(parseCollectionAction(next?.custom_id ?? '')).toEqual({ view: 'binder', family: 0, page: 3 });
		expect(parseCollectionAction(back?.custom_id ?? '')).toEqual({ view: 'overview' });

		const pages = binderPage({}, 0, 1).pages;
		const first = partsOf(await binderPost({}, 0, 1)).filter((part) => part.type === BUTTON);
		const last = partsOf(await binderPost({}, 0, pages)).filter((part) => part.type === BUTTON);
		expect(first.map((button) => Boolean(button.disabled))).toEqual([true, true, false, false]);
		expect(last.map((button) => Boolean(button.disabled))).toEqual([false, true, true, false]);
	});

	it('draws a sheet as wide as the grid and only as tall as the rows it needs', async () => {
		const full = binderPage({}, 0, 1);
		const short = binderPage({}, 0, full.pages);
		const [fullSheet, shortSheet] = await Promise.all([
			renderBinderPage(full.slots).then((png) => sharp(png).metadata()),
			renderBinderPage(short.slots).then((png) => sharp(png).metadata()),
		]);
		expect([fullSheet.width, fullSheet.height]).toEqual([SHEET_W, sheetHeight(PAGE_SLOTS / COLUMNS)]);
		expect([shortSheet.width, shortSheet.height]).toEqual([
			SHEET_W,
			sheetHeight(Math.ceil(short.slots.length / COLUMNS)),
		]);
		expect(shortSheet.height).toBeLessThan(fullSheet.height ?? 0);
	});
});
