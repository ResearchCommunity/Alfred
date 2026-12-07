import { describe, expect, it } from 'vitest';
import type { ActionResult } from '../../src/features/chastity/game.ts';
import { actionPost, howReply, momentMessages } from '../../src/features/chastity/messages.ts';
import type { GameState } from '../../src/features/chastity/time.ts';
import { DEFAULT_WHEEL } from '../../src/features/chastity/wheel.ts';

const NOW = new Date('2026-11-15T12:00:00Z');
const state = (overrides: Partial<GameState> = {}): GameState => ({
	mode: 'locked',
	resumeMode: null,
	anchorAt: NOW,
	timerSeconds: 3600,
	bankSeconds: 0,
	happyHourUntil: null,
	...overrides,
});

const config = {
	ownerId: '100000000000000001',
	channelId: '200000000000000002',
	currencyName: 'dubloons',
	allowancePerDayHours: 8,
	walletCapHours: 24,
	startingBalanceHours: 24,
	bankCapHours: 24,
	multiplierFlatHours: 24,
	multiplierTargetDays: 14,
	multiplierTarget: 24,
	removeCostRatio: 3,
	bankShortfallFactor: 4,
	spinCostHours: 4,
	wheel: DEFAULT_WHEEL,
};

/** A spin's public post, for a Drain or Heist with the given deltas (in hours) */
const spin = (name: string, effect: 'bankDrain' | 'heist', bank: number, timer: number) => {
	const result: Extract<ActionResult, { ok: true }> = {
		ok: true,
		mode: 'locked',
		projection: { timerSeconds: 10 * 3600, bankSeconds: 0, timerZeroAt: null, bankDryAt: null },
		multiplier: 1,
		happyHourUntil: null,
		balanceSeconds: 0,
		roll: { tier: 'legendary', name, effect, minutes: 120 },
		event: {
			at: NOW,
			actorId: '300000000000000003',
			targetId: null,
			timerAfterSeconds: null,
			bankAfterSeconds: null,
			balanceAfterSeconds: null,
			rolledMinutes: null,
			rules: null,
			type: 'spin',
			source: 'wheel',
			costSeconds: 4 * 3600,
			creditSeconds: 0,
			timerDeltaSeconds: timer * 3600,
			bankDeltaSeconds: bank * 3600,
			multiplier: 1,
			reason: null,
			tier: 'legendary',
			effect,
			outcome: name,
		},
	};
	return JSON.stringify(actionPost(result, config).components);
};

/** A Happy hour spin's public post, with the happy hour ending `endsInHours` after the spin */
const happyHour = (endsInHours: number) => {
	const result: Extract<ActionResult, { ok: true }> = {
		ok: true,
		mode: 'locked',
		projection: { timerSeconds: 10 * 3600, bankSeconds: 0, timerZeroAt: null, bankDryAt: null },
		multiplier: 0.5,
		happyHourUntil: new Date(NOW.getTime() + endsInHours * 3600_000),
		balanceSeconds: 0,
		roll: { tier: 'rare', name: 'Happy hour', effect: 'happyHour', minutes: 60 },
		event: {
			at: NOW,
			actorId: '300000000000000003',
			targetId: null,
			timerAfterSeconds: null,
			bankAfterSeconds: null,
			balanceAfterSeconds: null,
			rolledMinutes: 60,
			rules: null,
			type: 'spin',
			source: 'wheel',
			costSeconds: 4 * 3600,
			creditSeconds: 0,
			timerDeltaSeconds: 0,
			bankDeltaSeconds: 0,
			multiplier: 1,
			reason: null,
			tier: 'rare',
			effect: 'happyHour',
			outcome: 'Happy hour',
		},
	};
	return JSON.stringify(actionPost(result, config).components);
};

describe('chastity messages', () => {
	it('explains the game from the config, with the owner mentioned and an optional own intro', () => {
		const text = JSON.stringify(howReply(config, 2).components);
		expect(text).toContain('<@100000000000000001> is locked in a real chastity cage');
		expect(text).toContain('gain **8 dubloons a day**');
		expect(text).toContain('**3 dubloons per hour**, no multiplier');
		expect(text).toContain('**4 dubloons × the multiplier**');
		expect(text).toContain("Right now it's **2.0x**");
		expect(JSON.stringify(howReply(config, null).components)).not.toContain('Right now');

		const own = JSON.stringify(howReply({ ...config, about: 'My own words.' }, null).components);
		expect(own).toContain('My own words.');
		expect(own).not.toContain('is locked in a real chastity cage');
	});

	it('says when a happy hour extended a running one', () => {
		expect(happyHour(1)).toContain('costs **half** for everyone for the next 1h');
		expect(happyHour(1.5)).toContain('the running happy hour lasts **1h longer**');
	});

	it("doesn't let a reason disguise a link", () => {
		const result: Extract<ActionResult, { ok: true }> = {
			ok: true,
			mode: 'locked',
			projection: { timerSeconds: 3600, bankSeconds: 0, timerZeroAt: null, bankDryAt: null },
			multiplier: 1,
			happyHourUntil: null,
			balanceSeconds: 0,
			event: {
				at: new Date(),
				actorId: '300000000000000003',
				targetId: null,
				timerAfterSeconds: null,
				bankAfterSeconds: null,
				balanceAfterSeconds: null,
				rolledMinutes: null,
				rules: null,
				type: 'add',
				source: 'member',
				costSeconds: 3600,
				creditSeconds: 0,
				timerDeltaSeconds: 3600,
				bankDeltaSeconds: 0,
				multiplier: 1,
				reason: '[free nitro](https://evil.example)',
				tier: null,
				effect: null,
				outcome: null,
			},
		};
		// Escaped as \[free nitro], which Discord shows as plain text instead of a link
		// (in the JSON below, that backslash appears doubled)
		const json = JSON.stringify(actionPost(result, config).components);
		expect(json).toContain(String.raw`\\[free nitro](https://evil.example)`);
	});

	it('says when Drain and Heist made up for a short unlock bank on the timer', () => {
		expect(spin('Drain', 'bankDrain', -2, 0)).toContain('**2h drained** from the unlock bank');
		expect(spin('Drain', 'bankDrain', -1, 4)).toContain(
			"what it couldn't take went on the timer ×4 (**+4h** on the timer)",
		);
		expect(spin('Drain', 'bankDrain', 0, 8)).toContain('the unlock bank was empty, so it all went on the timer ×4');
		expect(spin('Heist', 'heist', -2, 2)).toContain('**2h stolen** from the unlock bank and put on the timer');
		expect(spin('Heist', 'heist', -1, 6)).toContain('the timer got the rest ×4 on top (**+6h** on the timer)');
		expect(spin('Heist', 'heist', 0, 10)).toContain('the unlock bank was empty, so the timer got it ×4 on top');
	});

	it("doesn't promise unlock bank growth when the timer runs out while unlocked", () => {
		const text = JSON.stringify(momentMessages('timer-zero', state({ mode: 'unlocked' }), '1', NOW));
		expect(text).toContain('<@1> is still unlocked');
		expect(text).not.toContain('every minute now goes into your unlock bank');
	});

	it('announces the last hour in the channel only, with a mention and the live end time', () => {
		const messages = momentMessages('hour-left', state(), '1', NOW);
		const text = JSON.stringify(messages.channel.components);
		expect(text).toContain("Less than an hour left on <@1>'s timer");
		expect(text).toContain(`<t:${NOW.getTime() / 1000 + 3600}:R>`);
		expect(messages.dm).toBeNull();
	});
});
