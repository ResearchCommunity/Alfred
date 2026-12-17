// SPDX-License-Identifier: AGPL-3.0-only
import { Molecule } from 'openchemlib';
import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../src/features/rc-crate/catalog.ts';
import { renderStructure } from '../../src/features/rc-crate/structure.ts';

describe('RC Crate structures', () => {
	it('stores a printable, single-component SMILES with no net charge on every card', () => {
		const offenders: string[] = [];
		for (const card of CATALOG) {
			const molecule = Molecule.fromSmiles(card.smiles);
			let charge = 0;
			for (let atom = 0; atom < molecule.getAllAtoms(); atom++) charge += molecule.getAtomCharge(atom);
			if (!/^[\x21-\x7e]+$/.test(card.smiles) || card.smiles.includes('.') || charge !== 0)
				offenders.push(card.name);
		}
		expect(offenders).toEqual([]);
	});

	it('renders every card with a plausible formula and mass', () => {
		const offenders: string[] = [];
		for (const card of CATALOG) {
			const structure = renderStructure(card.id, 0, 0, 200, 150);
			if (!structure || !/^[A-Z]/.test(structure.formula) || structure.mass <= 40) offenders.push(card.name);
		}
		expect(offenders).toEqual([]);
	});

	it('shares a structure only where a card stands in for another compound', () => {
		const groups = Map.groupBy(CATALOG, (card) => Molecule.fromSmiles(card.smiles).getIDCode());
		const shared = [...groups.values()]
			.filter((cards) => cards.length > 1)
			.map((cards) => cards.map((c) => c.name).toSorted((a, b) => a.localeCompare(b)))
			.toSorted((a, b) => (a[0] ?? '').localeCompare(b[0] ?? ''));
		expect(shared).toEqual([
			['Mitragynine', 'Mitragynine'],
			['Psilocybin', 'Psilocybin'],
		]);
	});
});
