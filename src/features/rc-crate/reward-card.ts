// SPDX-License-Identifier: AGPL-3.0-only
// Dedicated collectible artwork. The original Alfred reel remains unchanged.
import sharp from 'sharp';
import { CARDS, DEFAULT_WHEEL, TIERS, type Card, type Tier } from './engine.ts';
import { renderSpin, type RenderedSpin } from './spin-animation.ts';

const COLORS: Record<Tier, string> = {
	common: '#8b98ad',
	uncommon: '#4f8cff',
	rare: '#b45cff',
	epic: '#ff6abe',
	legendary: '#f7d04a',
};
const escapeXml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// Family accents are independent from game rarity.
type Theme = { ink: string; paper: string };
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

/** Dark catalogue plate with no decorative chart or illustration. */
export function rewardSvg(card: Card): string {
	const color = COLORS[card.tier];
	const theme = THEMES[card.set] ?? fallback;
	const nameLength = Array.from(new Intl.Segmenter().segment(card.name)).length;
	const nameSize = Math.min(37, Math.floor(584 / (Math.max(1, nameLength) * .78)));
	const number = String(card.id + 1).padStart(3, '0');
	const family = CARDS.filter(c => c.set === card.set);
	const familyNumber = String(Object.keys(THEMES).indexOf(card.set) + 1).padStart(2, '0');
	const tierIndex = TIERS.indexOf(card.tier);
	const marks = TIERS.map((_, i) => `<rect x="${573 + i * 9}" y="20" width="6" height="3" rx="1" fill="${color}" opacity="${i <= tierIndex ? 1 : .22}"/>`).join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="190" viewBox="0 0 640 190">
	<defs>
		<linearGradient id="paper" x2="1" y2="1"><stop stop-color="#181c22"/><stop offset="1" stop-color="#101318"/></linearGradient>
		<linearGradient id="family"><stop stop-color="${theme.paper}"/><stop offset="1" stop-color="#14171d"/></linearGradient>
		<pattern id="grain" width="17" height="13" patternUnits="userSpaceOnUse"><path d="M2 3h1m8 7h1m6 -5h1M5 11h1" stroke="#b3bfce" stroke-opacity=".07"/></pattern>
	</defs>
	<rect x="1" y="1" width="638" height="188" rx="8" fill="url(#paper)" stroke="#505965" stroke-width="1.5"/>
	<rect x="6" y="6" width="628" height="178" rx="5" fill="url(#grain)" stroke="#343c46"/>
	<path d="M10 10H52M10 10V32M630 180H588M630 180V158" fill="none" stroke="${color}" stroke-width="1.5"/>
	<g font-family="DejaVu Sans, sans-serif">
		<text x="19" y="24" font-size="11" font-weight="bold" letter-spacing="1.7" fill="#f3f0e9">RC CRATE</text>
		<text x="107" y="24" font-size="9" letter-spacing="1.1" fill="#9ea8b5">SERIES 02 / REFERENCE CATALOGUE</text>
		${marks}
		<rect x="12" y="34" width="404" height="20" rx="2" fill="url(#family)" stroke="${theme.ink}" stroke-opacity=".3"/>
		<rect x="12" y="34" width="3" height="20" fill="${theme.ink}"/>
		<text x="22" y="48" font-size="10" font-weight="bold" letter-spacing=".8" fill="${theme.ink}">${escapeXml(card.set.toUpperCase())}</text>
		<text x="407" y="48" font-size="9" text-anchor="end" fill="#c4cbd4">FAMILY ${familyNumber} / 12</text>
		<text x="428" y="44" font-size="9" letter-spacing="1" fill="#a5aeba">GAME RARITY</text>
		<text x="620" y="46" font-size="13" font-weight="bold" text-anchor="end" fill="${color}">${card.tier.toUpperCase()}</text>
		<text x="19" y="100" font-family="Georgia, DejaVu Serif, serif" font-size="${nameSize}" font-weight="bold" fill="#f1eee8">${escapeXml(card.name)}</text>
		<path d="M19 113H620" stroke="#4b5562" stroke-width=".8"/>
		<text x="19" y="127" font-size="9" letter-spacing="1.1" fill="#9ea8b5">CATALOGUE INDEX</text>
		<text x="219" y="127" font-size="9" letter-spacing="1.1" fill="#9ea8b5">SET SIZE</text>
		<text x="19" y="147" font-size="15" font-weight="bold" fill="#e1e4e9">NO. ${number} / 464</text>
		<text x="219" y="147" font-size="15" font-weight="bold" fill="#e1e4e9">${family.length} cards</text>
		<path d="M19 156H620" stroke="#4b5562" stroke-width=".8"/>
		<text x="19" y="171" font-size="9" letter-spacing="1.5" fill="#aeb7c2">ALBERT THE DEALER</text>
		<text x="620" y="171" text-anchor="end" font-size="9" letter-spacing=".5" fill="#aeb7c2">FICTIONAL COLLECTIBLE</text>
	</g>
</svg>`;
}

export async function renderRewardCard(card: Card): Promise<RenderedSpin['result']> {
	return { name: 'card.png', data: await sharp(Buffer.from(rewardSvg(card))).png().toBuffer() };
}

export async function renderCaseOpening(card: Card): Promise<RenderedSpin> {
	const spin = await renderSpin(DEFAULT_WHEEL, card);
	try {
		return { ...spin, result: await renderRewardCard(card) };
	} catch {
		// If the dedicated artwork fails, retain Alfred's original result attachment.
		return spin;
	}
}
