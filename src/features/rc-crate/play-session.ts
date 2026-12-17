// SPDX-License-Identifier: AGPL-3.0-only
// Transport-independent command boundary. The renderer never chooses the outcome.
import type { CrateEconomy, Player, ActionReply } from './economy.ts';
import { DEFAULT_WHEEL, type Card, type Tier } from './engine.ts';
import type { RenderedSpin } from './spin-animation.ts';

export type Render = (card: Card) => Promise<RenderedSpin>;
export interface OpeningReply {
	receipt: ActionReply;
	media?: RenderedSpin;
	presentation: 'animation' | 'recorded-result' | 'text-fallback' | 'denied';
}
export class PlaySession {
	private readonly economy: CrateEconomy;
	private readonly render: Render;
	private readonly onRenderError: (error: unknown) => void;

	constructor(economy: CrateEconomy, render: Render, onRenderError: (error: unknown) => void = () => {}) {
		this.economy = economy;
		this.render = render;
		this.onRenderError = onRenderError;
	}
	balance(player: Player) {
		return this.economy.view(player);
	}
	daily(player: Player, requestId: string) {
		return this.economy.act(player, requestId, 'daily');
	}
	craft(player: Player, requestId: string, tier: Tier) {
		return this.economy.act(player, requestId, 'craft', tier);
	}
	odds() {
		const total = DEFAULT_WHEEL.reduce((sum, t) => sum + t.weight, 0);
		return DEFAULT_WHEEL.map((t) => ({
			tier: t.tier,
			cards: t.outcomes.length,
			tierChance: t.weight / total,
			cardChance: t.weight / total / t.outcomes.length,
		}));
	}
	async open(player: Player, requestId: string): Promise<OpeningReply> {
		const receipt = await this.economy.act(player, requestId, 'open');
		const result = receipt.result;
		if (result.kind !== 'open') throw Error('Incorrect economy response');
		if (!result.ok) return { receipt, presentation: 'denied' };
		if (receipt.replayed) return { receipt, presentation: 'recorded-result' };
		try {
			return { receipt, media: await this.render(result.card), presentation: 'animation' };
		} catch (error) {
			// The award is durable. Never issue a replacement draw, debit or refund here.
			try {
				this.onRenderError(error);
			} catch {
				/* logging cannot hide the committed result */
			}
			return { receipt, presentation: 'text-fallback' };
		}
	}
}
