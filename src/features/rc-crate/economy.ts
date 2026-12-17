// SPDX-License-Identifier: AGPL-3.0-only
// Free tokens, dust and cards. No connection to Alfred's other wallets.
import { randomInt } from 'node:crypto';
import { CARDS, drawCrate, findCard, TIERS, type Card, type Tier } from './engine.ts';

export interface EconomyRules {
	readonly startingBalance: number;
	readonly dailyAllowance: number;
	readonly openingCost: number;
}
export const RULES: EconomyRules = Object.freeze({ startingBalance: 500, dailyAllowance: 500, openingCost: 50 });
export function economyRules(overrides: Partial<EconomyRules> = {}): EconomyRules {
	const rules = { ...RULES, ...overrides };
	for (const n of [rules.startingBalance, rules.dailyAllowance, rules.openingCost])
		if (!Number.isSafeInteger(n) || n < 0 || n > 1_000_000) throw Error('Invalid economy rules');
	if (rules.openingCost === 0) throw Error('Opening cost must be positive');
	return Object.freeze(rules);
}
/** Dust a duplicate leaves behind, by its rarity */
export const DUST_VALUE: Readonly<Record<Tier, number>> = Object.freeze({
	common: 1,
	uncommon: 2,
	rare: 5,
	epic: 12,
	legendary: 50,
});
/** Dust that crafts a guaranteed new card of a rarity */
export const CRAFT_COST: Readonly<Record<Tier, number>> = Object.freeze({
	common: 50,
	uncommon: 100,
	rare: 250,
	epic: 600,
	legendary: 1500,
});
export const RECEIPT_WINDOW_MS = 24 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const MAX_RECEIPTS = 512;
const MAX_ATTEMPTS = 32;
const DISCORD_EPOCH = 1420070400000n;

export type Player = { guildId: string; userId: string };
export type Action = 'daily' | 'open' | 'craft';
export type Result =
	| { kind: 'daily'; ok: true; granted: number; balance: number }
	| { kind: 'daily'; ok: false; reason: 'already-claimed'; balance: number }
	| {
			kind: 'open';
			ok: true;
			card: Card;
			cost: number;
			copies: number;
			balance: number;
			dustGained: number;
			dust: number;
	  }
	| { kind: 'open'; ok: false; reason: 'insufficient-tokens'; balance: number }
	| { kind: 'craft'; ok: true; card: Card; cost: number; dust: number }
	| {
			kind: 'craft';
			ok: false;
			reason: 'insufficient-dust' | 'tier-complete';
			tier: Tier;
			cost: number;
			dust: number;
	  };
export type Receipt = { requestId: string; result: Result };
export interface PlayerState {
	_id: string;
	schemaVersion: 1;
	version: number;
	balance: number;
	copies: Record<string, number>;
	/** Absent on players saved before crafting existed, which means none */
	dust?: number;
	lastClaimDay: string;
	receipts: Receipt[];
}
export interface Store {
	load(id: string): Promise<PlayerState | null>;
	/** Insert when expectedVersion is null; otherwise compare-and-swap. */
	commit(next: PlayerState, expectedVersion: number | null): Promise<boolean>;
}
export type ActionReply = { result: Result; replayed: boolean };
export class EconomyError extends Error {
	readonly code: 'invalid-id' | 'expired' | 'future' | 'request-conflict' | 'busy' | 'overflow' | 'invalid-state';
	constructor(code: EconomyError['code'], message: string) {
		super(message);
		this.code = code;
		this.name = 'EconomyError';
	}
}
function snowflake(value: string): bigint {
	if (!/^[1-9][0-9]{0,19}$/.test(value) || BigInt(value) > (1n << 64n) - 1n)
		throw new EconomyError('invalid-id', 'Invalid Discord identifier');
	return BigInt(value);
}
export function interactionTime(id: string): number {
	return Number((snowflake(id) >> 22n) + DISCORD_EPOCH);
}
export function playerKey(player: Player): string {
	snowflake(player.guildId);
	snowflake(player.userId);
	return player.guildId + ':' + player.userId;
}
function checked(value: number): number {
	if (!Number.isSafeInteger(value) || value < 0) throw new EconomyError('overflow', 'Invalid economy integer');
	return value;
}
function initial(id: string, day: string, rules: EconomyRules): PlayerState {
	return {
		_id: id,
		schemaVersion: 1,
		version: 0,
		balance: rules.startingBalance,
		copies: {},
		lastClaimDay: day,
		receipts: [],
	};
}
function today(now: number): string {
	return new Date(now).toISOString().slice(0, 10);
}
function canClaim(last: string, day: string): boolean {
	return last < day;
}
function assertState(s: PlayerState, id: string): void {
	if (
		s._id !== id ||
		s.schemaVersion !== 1 ||
		!Number.isSafeInteger(s.version) ||
		s.version < 0 ||
		!Number.isSafeInteger(s.balance) ||
		s.balance < 0 ||
		(s.dust !== undefined && (!Number.isSafeInteger(s.dust) || s.dust < 0)) ||
		!s.copies ||
		typeof s.copies !== 'object' ||
		Array.isArray(s.copies) ||
		!Array.isArray(s.receipts) ||
		s.receipts.length > MAX_RECEIPTS ||
		typeof s.lastClaimDay !== 'string' ||
		!/^\d{4}-\d{2}-\d{2}$/.test(s.lastClaimDay)
	)
		throw new EconomyError('invalid-state', 'Unsupported or damaged player state');
	for (const [key, n] of Object.entries(s.copies))
		if (
			!/^\d+$/.test(key) ||
			String(Number(key)) !== key ||
			!findCard(Number(key)) ||
			!Number.isSafeInteger(n) ||
			n <= 0
		)
			throw new EconomyError('invalid-state', 'Invalid inventory');
	const ids = new Set<string>();
	for (const receipt of s.receipts) {
		interactionTime(receipt.requestId);
		if (ids.has(receipt.requestId) || !receipt.result || !['daily', 'open', 'craft'].includes(receipt.result.kind))
			throw new EconomyError('invalid-state', 'Invalid interaction receipt');
		ids.add(receipt.requestId);
	}
}

/** Server-authoritative economy. Call only with authenticated Discord identifiers.
 * The same interaction ID returns its original result, even after a process restart.
 * A successful commit changes balance, inventory, daily markers and receipt together.
 */
export class CrateEconomy {
	private readonly store: Store;
	private readonly clock: () => number;
	private readonly draw: () => Card;
	private readonly rules: EconomyRules;
	constructor(
		store: Store,
		clock: () => number = Date.now,
		draw: () => Card = drawCrate,
		rules: Partial<EconomyRules> = {},
	) {
		this.store = store;
		this.clock = clock;
		this.draw = draw;
		this.rules = economyRules(rules);
	}

	async view(player: Player) {
		const id = playerKey(player);
		const day = today(this.clock());
		let s = await this.store.load(id);
		if (!s) {
			const created = initial(id, day, this.rules);
			s = (await this.store.commit(created, null)) ? created : await this.store.load(id);
			if (!s) throw new EconomyError('busy', 'Player initialization raced; retry');
		}
		assertState(s, id);
		return {
			balance: s.balance,
			dailyAvailable: canClaim(s.lastClaimDay, day),
			affordableOpenings: Math.floor(s.balance / this.rules.openingCost),
			distinct: Object.keys(s.copies).length,
			dust: s.dust ?? 0,
			total: Object.values(s.copies).reduce((a, b) => checked(a + b), 0),
			copies: { ...s.copies },
		};
	}

	/** `tier` is required for a craft and ignored otherwise */
	async act(player: Player, requestId: string, action: Action, tier?: Tier): Promise<ActionReply> {
		const id = playerKey(player);
		if (action !== 'daily' && action !== 'open' && action !== 'craft')
			throw new EconomyError('request-conflict', 'Unknown action');
		if (action === 'craft' && (tier === undefined || !TIERS.includes(tier)))
			throw new EconomyError('request-conflict', 'Crafting needs a rarity');
		const issued = interactionTime(requestId);
		// Keep the selected winner fixed throughout CAS retries. Never render in this loop.
		let winner: Card | undefined;
		let crafted: Card | undefined;
		for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
			const now = this.clock();
			if (issued <= now - RECEIPT_WINDOW_MS) throw new EconomyError('expired', 'Interaction is too old');
			if (issued > now + FUTURE_TOLERANCE_MS)
				throw new EconomyError('future', 'Interaction timestamp is in the future');
			// oxlint-disable-next-line no-await-in-loop -- each CAS retry must read the latest committed version
			const loaded = await this.store.load(id);
			const day = today(now);
			const s = loaded ?? initial(id, day, this.rules);
			assertState(s, id);
			const existing = s.receipts.find((r) => r.requestId === requestId);
			if (existing) {
				if (existing.result.kind !== action)
					throw new EconomyError('request-conflict', 'Interaction already used for a different action');
				return { result: structuredClone(existing.result), replayed: true };
			}
			const receipts = s.receipts.filter((r) => interactionTime(r.requestId) > now - RECEIPT_WINDOW_MS);
			// Do not discard any live receipt to make room. Reject new actions safely.
			if (receipts.length >= MAX_RECEIPTS)
				throw new EconomyError('busy', 'Too many recent actions; try again later');
			const next: PlayerState = { ...s, version: checked(s.version + 1), copies: { ...s.copies }, receipts };
			let result: Result;
			if (action === 'daily') {
				if (!canClaim(s.lastClaimDay, day))
					result = { kind: 'daily', ok: false, reason: 'already-claimed', balance: s.balance };
				else {
					next.balance = checked(s.balance + this.rules.dailyAllowance);
					next.lastClaimDay = day;
					result = { kind: 'daily', ok: true, granted: this.rules.dailyAllowance, balance: next.balance };
				}
			} else if (action === 'craft' && tier !== undefined) {
				const cost = CRAFT_COST[tier];
				const dust = s.dust ?? 0;
				const missing = CARDS.filter((card) => card.tier === tier && !s.copies[String(card.id)]);
				if (missing.length === 0)
					result = { kind: 'craft', ok: false, reason: 'tier-complete', tier, cost, dust };
				else if (dust < cost)
					result = { kind: 'craft', ok: false, reason: 'insufficient-dust', tier, cost, dust };
				else {
					// A retry may find that a concurrent opening already delivered the chosen card
					if (!crafted || s.copies[String(crafted.id)]) crafted = missing[randomInt(missing.length)]!;
					next.dust = checked(dust - cost);
					next.copies[String(crafted.id)] = 1;
					result = { kind: 'craft', ok: true, card: crafted, cost, dust: next.dust };
				}
			} else {
				const cost = this.rules.openingCost;
				if (s.balance < cost)
					result = { kind: 'open', ok: false, reason: 'insufficient-tokens', balance: s.balance };
				else {
					if (!winner) {
						const proposed = this.draw();
						const card = findCard(proposed.id);
						if (!card || card.name !== proposed.name || card.tier !== proposed.tier)
							throw new EconomyError('invalid-state', 'Unknown draw result');
						winner = card;
					}
					next.balance = checked(s.balance - cost);
					const copies = checked((s.copies[String(winner.id)] ?? 0) + 1);
					next.copies[String(winner.id)] = copies;
					const dustGained = copies > 1 ? DUST_VALUE[winner.tier] : 0;
					next.dust = checked((s.dust ?? 0) + dustGained);
					result = {
						kind: 'open',
						ok: true,
						card: winner,
						cost,
						copies,
						balance: next.balance,
						dustGained,
						dust: next.dust,
					};
				}
			}
			next.receipts.push({ requestId, result });
			// oxlint-disable-next-line no-await-in-loop -- finish the CAS before retrying against a new version
			if (await this.store.commit(next, loaded?.version ?? null))
				return { result: structuredClone(result), replayed: false };
		}
		throw new EconomyError('busy', 'Concurrent updates; retry the same interaction');
	}
}
