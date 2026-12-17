// SPDX-License-Identifier: AGPL-3.0-only
// The image of one binder page: owned cards as miniatures, missing ones as numbered empty slots.
import sharp from 'sharp';
import { COLUMNS } from './collection.ts';
import type { Card } from './engine.ts';
import { RARITY_STYLE } from './rarity-style.ts';
import { familyTheme, rewardSvg } from './reward-card.ts';

/** rewardSvg draws a card at 500 units wide */
const CARD_WIDTH = 500;
export const TILE_W = 220;
export const TILE_H = 308;
const GAP = 18;
export const SHEET_W = GAP + COLUMNS * (TILE_W + GAP);
/** A short last page gets a short sheet */
export const sheetHeight = (rows: number) => GAP + rows * (TILE_H + GAP);

const escapeXml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const slotOrigin = (index: number) => ({
	x: GAP + (index % COLUMNS) * (TILE_W + GAP),
	y: GAP + Math.floor(index / COLUMNS) * (TILE_H + GAP),
});

// A page is flipped through again and again, so each miniature is drawn once
const MAX_THUMBNAILS = 256;
const thumbnails = new Map<number, Promise<Buffer>>();

function thumbnail(card: Card): Promise<Buffer> {
	const cached = thumbnails.get(card.id);
	if (cached) return cached;
	const drawn = sharp(Buffer.from(rewardSvg(card)), { density: (72 * TILE_W) / CARD_WIDTH })
		.resize({ width: TILE_W, height: TILE_H, fit: 'fill' })
		.png()
		.toBuffer();
	thumbnails.set(card.id, drawn);
	// A failed render must not be remembered
	void drawn.catch(() => thumbnails.delete(card.id));
	const oldest = thumbnails.keys().next().value;
	if (thumbnails.size > MAX_THUMBNAILS && oldest !== undefined) thumbnails.delete(oldest);
	return drawn;
}

/** A dashed slot for a card that isn't collected yet: its number, rarity and name, all muted */
function emptySlot(card: Card, index: number): string {
	const { x, y } = slotOrigin(index);
	const number = String(card.id + 1).padStart(3, '0');
	const ink = familyTheme(card.set).ink;
	return `<g transform="translate(${x} ${y})" font-family="DejaVu Sans, sans-serif" text-anchor="middle">
		<rect x="1.5" y="1.5" width="${TILE_W - 3}" height="${TILE_H - 3}" rx="16" fill="#0d1014" stroke="${ink}" stroke-opacity=".3" stroke-width="2" stroke-dasharray="7 7"/>
		<text x="${TILE_W / 2}" y="${TILE_H / 2 - 4}" font-size="50" font-weight="bold" fill="#232933">${number}</text>
		<circle cx="${TILE_W / 2}" cy="${TILE_H / 2 + 28}" r="6" fill="${RARITY_STYLE[card.tier].color}" opacity=".75"/>
		<text x="${TILE_W / 2}" y="${TILE_H / 2 + 66}" font-size="16" font-weight="bold" fill="#5a6370">${escapeXml(card.name)}</text>
	</g>`;
}

/** The ×N pill on a duplicate, in the corner of its card */
function duplicateBadge(card: Card, copies: number, index: number): string {
	const { x, y } = slotOrigin(index);
	const label = `×${copies}`;
	const width = 20 + label.length * 12;
	const left = x + TILE_W - 10 - width;
	const top = y + TILE_H - 10 - 28;
	return `<g font-family="DejaVu Sans, sans-serif" text-anchor="middle">
		<rect x="${left}" y="${top}" width="${width}" height="28" rx="14" fill="#0b0d11" fill-opacity=".88" stroke="${RARITY_STYLE[card.tier].color}" stroke-width="2"/>
		<text x="${left + width / 2}" y="${top + 20}" font-size="17" font-weight="bold" fill="#f4efe6">${label}</text>
	</g>`;
}

export async function renderBinderPage(slots: ReadonlyArray<{ card: Card; copies: number }>): Promise<Buffer> {
	const height = sheetHeight(Math.max(1, Math.ceil(slots.length / COLUMNS)));
	const backdrop = `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_W}" height="${height}">
		<rect width="${SHEET_W}" height="${height}" rx="24" fill="#14171c"/>
		${slots.map(({ card, copies }, i) => (copies > 0 ? '' : emptySlot(card, i))).join('')}
	</svg>`;
	const badges = `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_W}" height="${height}">
		${slots.map(({ card, copies }, i) => (copies > 1 ? duplicateBadge(card, copies, i) : '')).join('')}
	</svg>`;
	const owned = slots.flatMap(({ card, copies }, i) => (copies > 0 ? [{ card, i }] : []));
	const cards = await Promise.all(
		owned.map(async ({ card, i }) => ({
			input: await thumbnail(card),
			left: slotOrigin(i).x,
			top: slotOrigin(i).y,
		})),
	);
	return sharp(Buffer.from(backdrop))
		.composite([...cards, { input: Buffer.from(badges), left: 0, top: 0 }])
		.png()
		.toBuffer();
}
