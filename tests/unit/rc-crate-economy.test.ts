import { describe, expect, it } from 'vitest';
import {
	CrateEconomy,
	CRAFT_COST,
	DUST_VALUE,
	type PlayerState,
	type Store,
} from '../../src/features/rc-crate/economy.ts';
import { CARDS, type Card, type Tier } from '../../src/features/rc-crate/engine.ts';

const NOW = Date.UTC(2026, 11, 17, 12);
const player = { guildId: '100000000000000001', userId: '100000000000000002' };
const key = `${player.guildId}:${player.userId}`;
let sequence = 0;
/** A Discord snowflake issued at NOW, unique per call */
const requestId = () => String(((BigInt(NOW) - 1420070400000n) << 22n) | BigInt(++sequence));

class MemoryStore implements Store {
	readonly docs = new Map<string, PlayerState>();
	load(id: string) {
		return Promise.resolve(structuredClone(this.docs.get(id) ?? null));
	}
	commit(next: PlayerState, expected: number | null) {
		if ((this.docs.get(next._id)?.version ?? null) !== expected) return Promise.resolve(false);
		this.docs.set(next._id, structuredClone(next));
		return Promise.resolve(true);
	}
}

const ofTier = (tier: Tier) => CARDS.filter((card) => card.tier === tier);
function seeded(store: MemoryStore, state: Partial<PlayerState>) {
	store.docs.set(key, {
		_id: key,
		schemaVersion: 1,
		version: 1,
		balance: 10_000,
		copies: {},
		lastClaimDay: '2026-12-17',
		receipts: [],
		...state,
	});
}
const economy = (store: Store, draw: () => Card = () => CARDS[0]!) => new CrateEconomy(store, () => NOW, draw);

describe('RC Crate dust', () => {
	it('leaves dust behind for duplicates only, by rarity', async () => {
		const store = new MemoryStore();
		const legendary = ofTier('legendary')[0]!;
		const game = economy(store, () => legendary);
		const first = (await game.act(player, requestId(), 'open')).result;
		const second = (await game.act(player, requestId(), 'open')).result;
		expect(first).toMatchObject({ ok: true, copies: 1, dustGained: 0, dust: 0 });
		expect(second).toMatchObject({ ok: true, copies: 2, dustGained: DUST_VALUE.legendary, dust: 50 });
		expect((await game.view(player)).dust).toBe(50);
	});

	it('treats a player saved before dust existed as having none', async () => {
		const store = new MemoryStore();
		seeded(store, {});
		expect((await economy(store).view(player)).dust).toBe(0);
	});
});

describe('RC Crate crafting', () => {
	it('turns dust into a card of the chosen rarity that the player was missing', async () => {
		const store = new MemoryStore();
		const epics = ofTier('epic');
		const owned = Object.fromEntries(epics.slice(0, -2).map((card) => [String(card.id), 1]));
		seeded(store, { copies: owned, dust: CRAFT_COST.epic + 7 });
		const id = requestId();
		const { result } = await economy(store).act(player, id, 'craft', 'epic');
		if (result.kind !== 'craft' || !result.ok) throw new Error('craft refused');
		expect(result.card.tier).toBe('epic');
		expect(owned[String(result.card.id)]).toBeUndefined();
		expect(result.dust).toBe(7);

		// Retrying the same interaction replays it without charging again
		const replay = await economy(store).act(player, id, 'craft', 'epic');
		expect(replay.replayed).toBe(true);
		expect(replay.result).toEqual(result);
		expect((await economy(store).view(player)).dust).toBe(7);
	});

	it('refuses without enough dust or once the rarity is complete, and changes nothing', async () => {
		const store = new MemoryStore();
		const legendaries = Object.fromEntries(ofTier('legendary').map((card) => [String(card.id), 1]));
		seeded(store, { copies: legendaries, dust: CRAFT_COST.rare - 1 });
		const game = economy(store);
		expect((await game.act(player, requestId(), 'craft', 'rare')).result).toMatchObject({
			ok: false,
			reason: 'insufficient-dust',
		});
		expect((await game.act(player, requestId(), 'craft', 'legendary')).result).toMatchObject({
			ok: false,
			reason: 'tier-complete',
		});
		const view = await game.view(player);
		expect([view.dust, view.distinct]).toEqual([CRAFT_COST.rare - 1, ofTier('legendary').length]);
	});

	it('will not craft without a rarity', async () => {
		await expect(economy(new MemoryStore()).act(player, requestId(), 'craft')).rejects.toThrow('rarity');
	});
});
