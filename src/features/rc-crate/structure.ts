// SPDX-License-Identifier: AGPL-3.0-only
// Skeletal formulas for the cards, drawn with OpenChemLib from the SMILES stored on each catalog row.
import { Molecule } from 'openchemlib';
import { CATALOG } from './catalog.ts';

export interface Structure {
	/** Nested <svg> element, sized to the requested box */
	svg: string;
	/** Hill formula, e.g. C12H16N2O */
	formula: string;
	/** Molar mass in g/mol */
	mass: number;
}

const SMILES_BY_ID: ReadonlyMap<number, string> = new Map(CATALOG.map((card) => [card.id, card.smiles]));

const INK = '#ece6da';

/** OpenChemLib draws black bonds and textbook element colours for white paper: lift them for a dark card */
function recolor(svg: string): string {
	return svg.replaceAll(/rgb\((\d+),(\d+),(\d+)\)/g, (_, r: string, g: string, b: string) => {
		const channels = [r, g, b].map(Number);
		if (channels.every((c) => c === 0)) return INK;
		const lifted = channels.map((c) => Math.round(c + (255 - c) * 0.45));
		return `rgb(${lifted.join(',')})`;
	});
}

export function renderStructure(cardId: number, x: number, y: number, width: number, height: number): Structure | null {
	const smiles = SMILES_BY_ID.get(cardId);
	if (smiles === undefined) return null;
	const molecule = Molecule.fromSmiles(smiles);
	const { formula, relativeWeight } = molecule.getMolecularFormula();
	const svg = molecule
		.toSVG(width, height, `mol${cardId}`, {
			strokeWidth: 2.2,
			factorTextSize: 1.15,
			fontWeight: 'bold',
			// Keeps small molecules (GBL, amphetamine) from being blown up to fill the window
			maxAVBL: 50,
			suppressChiralText: true,
			suppressCIPParity: true,
			suppressESR: true,
			noStereoProblem: true,
		})
		.replace('<svg ', `<svg x="${x}" y="${y}" `)
		.replaceAll('font-family: sans-serif', 'font-family: DejaVu Sans, sans-serif');
	return { svg: recolor(svg), formula, mass: relativeWeight };
}
