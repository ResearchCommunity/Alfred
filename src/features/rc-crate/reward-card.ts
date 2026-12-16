// SPDX-License-Identifier: AGPL-3.0-only
// The card shown after the spin: a portrait trading card with the substance's skeletal formula.
import sharp from 'sharp';
import { CARDS, DEFAULT_WHEEL, type Card, type Tier } from './engine.ts';
import { RARITY_STYLE } from './rarity-style.ts';
import { renderSpin, type RenderedSpin } from './spin-animation.ts';
import { renderStructure } from './structure.ts';

const escapeXml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// Family accents are independent from game rarity.
export type Theme = { ink: string; paper: string };
const THEMES: Record<string, Theme> = {
	Pyros: { ink: '#e7aa7a', paper: '#291c22' },
	Tryptamines: { ink: '#a8d1c7', paper: '#132d35' },
	Nitazenes: { ink: '#cfb9da', paper: '#252334' },
	Cathinones: { ink: '#d9a1a0', paper: '#39272f' },
	Dissociatives: { ink: '#98cddd', paper: '#102d3a' },
	Phenethylamines: { ink: '#ead1a0', paper: '#343127' },
	Lysergamides: { ink: '#d0b1e6', paper: '#2a2344' },
	'Amphetamines & related': { ink: '#c4d9ef', paper: '#172d46' },
	Benzodiazepines: { ink: '#b8cdb5', paper: '#233931' },
	Stimulants: { ink: '#e4ce8d', paper: '#343023' },
	Cannabinoids: { ink: '#b8cf99', paper: '#203b2e' },
	Classics: { ink: '#ddc5a9', paper: '#3a302a' },
};
const fallback: Theme = { ink: '#c3cdd5', paper: '#1e2833' };
export const familyTheme = (set: string): Theme => THEMES[set] ?? fallback;

/** Frame gradient stops per rarity: light edge, base colour, dark edge */
const FRAMES: Record<Tier, readonly [string, string, string]> = {
	common: ['#c9d1dc', '#8b98ad', '#4a5262'],
	uncommon: ['#a9c6ff', '#4f8cff', '#1f3f86'],
	rare: ['#dcb6ff', '#b45cff', '#5a2391'],
	epic: ['#ffc2e3', '#ff6abe', '#8e2462'],
	legendary: ['#fff4c2', '#f7d04a', '#9a6b12'],
};

const W = 500;
const H = 700;
const ART = { x: 32, y: 92, w: 436, h: 420 };

/** Hill formula with the counts as subscripts */
function formulaTspans(formula: string): string {
	let lowered = false;
	return (formula.match(/\d+|\D+/g) ?? [])
		.map((part) => {
			const digits = /\d/.test(part);
			const shift = digits === lowered ? '' : ` dy="${digits ? 5 : -5}"`;
			lowered = digits;
			return `<tspan${shift}${digits ? ' font-size="16"' : ''}>${escapeXml(part)}</tspan>`;
		})
		.join('');
}

/** Shrinks long names to fit beside the rarity gem (DejaVu Sans Bold averages about 0.7em per character) */
function nameSize(name: string): number {
	const length = Array.from(new Intl.Segmenter().segment(name)).length;
	return Math.max(18, Math.min(36, Math.floor(400 / (Math.max(1, length) * 0.7))));
}

export function rewardSvg(card: Card): string {
	const theme = familyTheme(card.set);
	const rarity = RARITY_STYLE[card.tier];
	const [light, base, dark] = FRAMES[card.tier];
	const holo = card.tier === 'epic' || card.tier === 'legendary';
	const pad = 26;
	const structure = renderStructure(card.id, ART.x + pad, ART.y + pad, ART.w - pad * 2, ART.h - pad * 2);
	const number = `${String(card.id + 1).padStart(3, '0')}/${CARDS.length}`;

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
	<defs>
		<linearGradient id="frame" x1="0" y1="0" x2="1" y2="1">
			<stop stop-color="${light}"/><stop offset=".35" stop-color="${base}"/><stop offset=".7" stop-color="${dark}"/><stop offset="1" stop-color="${base}"/>
		</linearGradient>
		<linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
			<stop stop-color="${theme.paper}"/><stop offset="1" stop-color="#0e1014"/>
		</linearGradient>
		<radialGradient id="glow" cx=".5" cy=".46" r=".62">
			<stop stop-color="${theme.ink}" stop-opacity=".2"/><stop offset="1" stop-color="${theme.ink}" stop-opacity="0"/>
		</radialGradient>
		<linearGradient id="holo" x1="0" y1="0" x2="1" y2="1">
			<stop stop-color="#ff7ad9"/><stop offset=".25" stop-color="#7ad7ff"/><stop offset=".5" stop-color="#b6ff8a"/><stop offset=".75" stop-color="#ffe17a"/><stop offset="1" stop-color="#c58aff"/>
		</linearGradient>
		<pattern id="hex" width="24" height="41.57" patternUnits="userSpaceOnUse">
			<path d="M12 0l12 6.93v13.86L12 27.71 0 20.79V6.93zM12 27.71v13.86" fill="none" stroke="${theme.ink}" stroke-opacity=".06"/>
		</pattern>
		<clipPath id="art"><rect x="${ART.x}" y="${ART.y}" width="${ART.w}" height="${ART.h}" rx="10"/></clipPath>
	</defs>

	<rect width="${W}" height="${H}" rx="26" fill="url(#frame)"/>
	<rect x="12" y="12" width="${W - 24}" height="${H - 24}" rx="17" fill="url(#body)" stroke="#000" stroke-opacity=".5" stroke-width="2"/>

	<g font-family="DejaVu Sans, sans-serif">
		<text x="34" y="66" font-weight="bold" letter-spacing="-.3" font-size="${nameSize(card.name)}" fill="#f4efe6">${escapeXml(card.name)}</text>
		<circle cx="452" cy="54" r="13" fill="${base}" stroke="${light}" stroke-width="2"/>
		<circle cx="452" cy="54" r="5" fill="${light}" opacity=".9"/>

		<g clip-path="url(#art)">
			<rect x="${ART.x}" y="${ART.y}" width="${ART.w}" height="${ART.h}" fill="#0b0d11"/>
			<rect x="${ART.x}" y="${ART.y}" width="${ART.w}" height="${ART.h}" fill="url(#hex)"/>
			<rect x="${ART.x}" y="${ART.y}" width="${ART.w}" height="${ART.h}" fill="url(#glow)"/>
			${structure?.svg ?? ''}
			${holo ? `<rect x="${ART.x}" y="${ART.y}" width="${ART.w}" height="${ART.h}" fill="url(#holo)" opacity="${card.tier === 'legendary' ? 0.16 : 0.11}"/>` : ''}
		</g>
		<rect x="${ART.x}" y="${ART.y}" width="${ART.w}" height="${ART.h}" rx="10" fill="none" stroke="${base}" stroke-opacity=".7" stroke-width="2"/>

		<rect x="32" y="526" width="436" height="40" rx="8" fill="#0b0d11" fill-opacity=".55" stroke="${theme.ink}" stroke-opacity=".3"/>
		<text x="48" y="552" font-size="16" font-weight="bold" letter-spacing=".5" fill="${theme.ink}">${escapeXml(card.set)}</text>
		<text x="452" y="552" font-size="14" font-weight="bold" letter-spacing="1.5" text-anchor="end" fill="${base}">${escapeXml(rarity.label)}</text>

		${
			structure
				? `<text x="${W / 2}" y="610" font-size="26" font-weight="bold" text-anchor="middle" fill="#e8e3d9">${formulaTspans(structure.formula)}</text>
		<text x="${W / 2}" y="636" font-size="14" text-anchor="middle" fill="#9ba3ad">${structure.mass.toFixed(2)} g/mol</text>`
				: ''
		}

		<text x="34" y="668" font-size="12" letter-spacing="1" fill="#8a929c">${number}</text>
		<text x="466" y="668" font-size="12" font-weight="bold" letter-spacing="2" text-anchor="end" fill="#8a929c">RC CRATE</text>
	</g>
</svg>`;
}

/** Output pixels per card unit: the SVG is drawn at 500×700 and rasterised at 750×1050 */
const SCALE = 1.5;
const GLINT_FRAMES = 16;
const GLINT_FRAME_MS = 45;
const GLINT_CYCLE_MS = 3200;
const SPARKLE_FRAMES = 10;
/** Where a legendary card's sparkles twinkle: around the art window's corners */
const SPARKLES = [
	{ x: 58, y: 118, size: 22, phase: 0 },
	{ x: 446, y: 150, size: 16, phase: 0.35 },
	{ x: 420, y: 488, size: 20, phase: 0.7 },
];

/** One frame of the glint over the whole card: a soft streak at `sweep` (0..1), sparkles at `twinkle` (0..1) */
function glintSvg(card: Card, sweep: number | null, twinkle: number | null): string {
	const layers: string[] = [];
	if (sweep !== null) {
		const x = -160 + sweep * (W + 320);
		layers.push(
			`<g clip-path="url(#card)"><rect x="${x.toFixed(1)}" y="-60" width="90" height="${H + 120}" fill="url(#streak)" transform="rotate(18 ${(x + 45).toFixed(1)} ${H / 2})"/></g>`,
		);
	}
	if (twinkle !== null) {
		for (const s of SPARKLES) {
			const opacity = Math.max(0, Math.sin(Math.PI * 2 * (twinkle + s.phase))) * 0.9;
			if (opacity <= 0.01) continue;
			layers.push(
				`<text x="${s.x}" y="${s.y}" text-anchor="middle" dominant-baseline="central" font-family="DejaVu Sans, sans-serif" font-size="${s.size}" fill="#fff6d1" opacity="${opacity.toFixed(3)}">✦</text>`,
			);
		}
	}
	const peak = card.tier === 'legendary' ? 0.34 : 0.24;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${W * SCALE}" height="${H * SCALE}" viewBox="0 0 ${W} ${H}"><defs>
		<clipPath id="card"><rect width="${W}" height="${H}" rx="26"/></clipPath>
		<linearGradient id="streak" x1="0" x2="1">
			<stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="${peak}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
		</linearGradient></defs>${layers.join('')}</svg>`;
}

/** Epic and legendary cards glint forever: a sweep every few seconds, legendary sparkles in between */
async function renderGlint(base: Buffer, card: Card): Promise<Buffer> {
	const frame = (sweep: number | null, twinkle: number | null) =>
		sharp(base)
			.composite([{ input: Buffer.from(glintSvg(card, sweep, twinkle)) }])
			.png()
			.toBuffer();
	const rest = card.tier === 'legendary' ? SPARKLE_FRAMES : 1;
	const frames = await Promise.all([
		...Array.from({ length: GLINT_FRAMES }, (_, i) => frame(i / (GLINT_FRAMES - 1), null)),
		...Array.from({ length: rest }, (_, i) => frame(null, rest === 1 ? null : i / rest)),
	]);
	const restMs = (GLINT_CYCLE_MS - GLINT_FRAMES * GLINT_FRAME_MS) / rest;
	const delay = frames.map((_, i) => (i < GLINT_FRAMES ? GLINT_FRAME_MS : restMs));
	return sharp(frames, { join: { animated: true } })
		.webp({ delay, loop: 0, quality: 85, effort: 4 })
		.toBuffer();
}

export async function renderRewardCard(card: Card): Promise<RenderedSpin['result']> {
	const still = await sharp(Buffer.from(rewardSvg(card)), { density: 72 * SCALE })
		.png()
		.toBuffer();
	if (card.tier !== 'epic' && card.tier !== 'legendary') return { name: 'card.png', data: still };
	return { name: 'card.webp', data: await renderGlint(still, card) };
}

export async function renderCaseOpening(card: Card): Promise<RenderedSpin> {
	const spin = await renderSpin(DEFAULT_WHEEL, card);
	try {
		return { ...spin, result: await renderRewardCard(card) };
	} catch {
		// If the card fails to render, keep the spin's own result image.
		return spin;
	}
}
