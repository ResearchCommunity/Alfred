// SPDX-License-Identifier: AGPL-3.0-only
// RC Crate, a feature for Research Community's Alfred.
import { ApplyOptions } from '@sapphire/decorators';
import { Command } from '@sapphire/framework';
import {
	AttachmentBuilder,
	channelMention,
	ContainerBuilder,
	escapeMarkdown,
	InteractionContextType,
	MediaGalleryBuilder,
	MediaGalleryItemBuilder,
	MessageFlags,
	TextDisplayBuilder,
	time,
	TimestampStyles,
	userMention,
} from 'discord.js';
import { setTimeout } from 'node:timers/promises';
import { overviewPost } from '../collection-view.ts';
import { DocumentPlayerStore } from '../economy-repository.ts';
import { CRAFT_COST, CrateEconomy, DUST_VALUE, economyRules, type EconomyRules, type Player } from '../economy.ts';
import { CARDS, TIERS, type Tier } from '../engine.ts';
import { OpeningQueue } from '../opening-queue.ts';
import { PlaySession } from '../play-session.ts';
import { rarityAccent } from '../rarity-style.ts';
import { renderCrateOpening, renderRewardCard } from '../reward-card.ts';

const openingQueue = new OpeningQueue();
const ACCENT = 0x8b5cf6;
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const asTier = (value: string | null): Tier | undefined => TIERS.find((tier) => tier === value);
const tokens = (n: number) => `${n} ${n === 1 ? 'token' : 'tokens'}`;
/** Daily tokens reset at midnight UTC */
const nextDaily = () => {
	const now = new Date();
	return time(
		new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)),
		TimestampStyles.RelativeTime,
	);
};

/** Every RC Crate reply: one full-width container, optionally with an image */
function post(text: string, accent = ACCENT, image?: { name: string; data: Buffer }) {
	const container = new ContainerBuilder()
		.setAccentColor(accent)
		.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
	if (image)
		container.addMediaGalleryComponents(
			new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`)),
		);
	return {
		components: [container],
		flags: MessageFlags.IsComponentsV2 as const,
		allowedMentions: { parse: [] as [] },
		files: image ? [new AttachmentBuilder(image.data, { name: image.name })] : [],
		attachments: [],
	};
}

const tooPoor = (balance: number, cost: number) =>
	`A crate costs ${tokens(cost)} and you have ${balance}. Claim your daily tokens with \`/crate daily\`, or come back ${nextDaily()}.`;

function craftRefusalText(reason: 'insufficient-dust' | 'tier-complete', tier: Tier, dust: number): string {
	return reason === 'tier-complete'
		? `You already have every ${title(tier)} card.`
		: `A ${title(tier)} card costs ${CRAFT_COST[tier]} dust and you have ${dust}. Duplicates turn into dust.`;
}

/**
 * Openings and crafts are announced to the channel, so the ones that can't happen are turned down
 * privately first. Null means go ahead; the economy still has the final word
 */
async function refusal(
	economy: CrateEconomy,
	rules: EconomyRules,
	player: Player,
	sub: string,
	tier: Tier | undefined,
): Promise<string | null> {
	if (sub !== 'open' && sub !== 'craft') return null;
	if (sub === 'craft' && !tier) return 'Pick a rarity from the list.';
	const view = await economy.view(player);
	if (sub === 'open') return view.balance < rules.openingCost ? tooPoor(view.balance, rules.openingCost) : null;
	if (!tier) return null;
	const missing = CARDS.some((card) => card.tier === tier && !view.copies[String(card.id)]);
	if (!missing) return craftRefusalText('tier-complete', tier, view.dust);
	return view.dust < CRAFT_COST[tier] ? craftRefusalText('insufficient-dust', tier, view.dust) : null;
}

@ApplyOptions<Command.Options>({ name: 'crate', description: 'Open crates and collect substance cards' })
export class CrateCommand extends Command {
	public override registerApplicationCommands(registry: Command.Registry): void {
		if (!this.container.config.rcCrate) return;
		registry.registerChatInputCommand((builder) =>
			builder
				.setName(this.name)
				.setDescription(this.description)
				.setContexts(InteractionContextType.Guild)
				.addSubcommand((s) => s.setName('open').setDescription('Spend tokens on a crate with one card inside'))
				.addSubcommand((s) => s.setName('daily').setDescription("Claim today's free tokens"))
				.addSubcommand((s) => s.setName('balance').setDescription('Your tokens, dust and progress at a glance'))
				.addSubcommand((s) =>
					s.setName('odds').setDescription('How likely each rarity is, and how crafting works'),
				)
				.addSubcommand((s) =>
					s.setName('collection').setDescription('Browse your collection, family by family'),
				)
				.addSubcommand((s) =>
					s
						.setName('craft')
						.setDescription("Spend dust on a card you don't have yet")
						.addStringOption((o) =>
							o
								.setName('rarity')
								.setDescription('Rarity of the new card')
								.setRequired(true)
								.addChoices(
									TIERS.map((tier) => ({
										name: `${title(tier)} · ${CRAFT_COST[tier]} dust`,
										value: tier,
									})),
								),
						),
				),
		);
	}

	public override async chatInputRun(interaction: Command.ChatInputCommandInteraction<'cached'>): Promise<void> {
		const { config, db, pino } = this.container;
		const cfg = config.rcCrate;
		if (!cfg || interaction.guildId !== config.guildId || interaction.channelId !== cfg.channelId) {
			await interaction.reply({
				content: cfg ? `RC Crate is played in ${channelMention(cfg.channelId)}.` : 'RC Crate is turned off.',
				flags: MessageFlags.Ephemeral,
			});
			return;
		}
		const sub = interaction.options.getSubcommand();
		const player = { guildId: interaction.guildId, userId: interaction.user.id };
		const rules = economyRules({
			startingBalance: cfg.startingBalance,
			dailyAllowance: cfg.dailyAllowance,
			openingCost: cfg.openingCost,
		});
		const economy = new CrateEconomy(new DocumentPlayerStore(db), Date.now, undefined, rules);
		const tier = sub === 'craft' ? asTier(interaction.options.getString('rarity')) : undefined;
		const refused = await refusal(economy, rules, player, sub, tier).catch(() => null);
		if (refused) {
			await interaction.reply(
				Object.assign(post(refused), { flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral }),
			);
			return;
		}
		const announced = sub === 'open' || sub === 'craft';
		let releaseOpening: (() => void) | undefined;
		try {
			// Never charge before Discord acknowledges the interaction
			await interaction.deferReply(announced ? {} : { flags: MessageFlags.Ephemeral });
		} catch (error) {
			pino.warn({ err: error }, 'RC Crate acknowledgement failed; action not started');
			return;
		}
		try {
			if (sub === 'open') {
				releaseOpening = await openingQueue.acquire(cfg.maxQueuedOpenings, cfg.queueWaitSeconds * 1000);
				if (!releaseOpening) {
					await interaction.editReply(
						post("Too many crates are being opened right now. Try again in a moment; you weren't charged."),
					);
					return;
				}
			}
			const session = new PlaySession(economy, renderCrateOpening, (error) =>
				pino.warn({ err: error }, 'RC Crate renderer failed'),
			);

			if (sub === 'odds') {
				const rarities = session
					.odds()
					.map((t) => `${title(t.tier)}: ${(t.tierChance * 100).toFixed(0)}% · ${t.cards} cards`);
				await interaction.editReply(
					post(
						'## Odds\n' +
							'Each crate holds one card. The rarity is drawn first, then one of its cards, each equally likely.\n' +
							rarities.join('\n') +
							`\n\nA crate costs ${tokens(rules.openingCost)}, and \`/crate daily\` gives you ${tokens(rules.dailyAllowance)} a day. ` +
							"Tokens are free and can't be bought or cashed out. The spinning strip is just for show: your card is drawn before it starts.\n" +
							'### Duplicates and crafting\n' +
							'A duplicate turns into dust: ' +
							TIERS.map((t) => `${title(t)} ${DUST_VALUE[t]}`).join(' · ') +
							".\n`/crate craft` turns dust into a card of your chosen rarity that you don't have yet: " +
							TIERS.map((t) => `${title(t)} ${CRAFT_COST[t]}`).join(' · ') +
							'.',
					),
				);
				return;
			}

			if (sub === 'daily') {
				const { result } = await session.daily(player, interaction.id);
				if (result.kind !== 'daily') throw Error('Unexpected receipt');
				await interaction.editReply(
					post(
						result.ok
							? `## +${tokens(result.granted)}\nBalance: ${tokens(result.balance)}. More ${nextDaily()}.`
							: `Today's tokens are already in your balance (${tokens(result.balance)}). More ${nextDaily()}.`,
					),
				);
				return;
			}

			if (sub === 'balance' || sub === 'collection') {
				const view = await session.balance(player);
				if (sub === 'collection') {
					await interaction.editReply(overviewPost(view.copies, view.dust));
					return;
				}
				await interaction.editReply(
					post(
						`## Your balance\n**${tokens(view.balance)}** · enough for ${view.affordableOpenings} ${view.affordableOpenings === 1 ? 'crate' : 'crates'}\n` +
							`**${view.dust} dust**\n` +
							`**${view.distinct} / ${CARDS.length}** cards collected\n` +
							(view.dailyAvailable
								? "Today's tokens are waiting: `/crate daily`"
								: `Today's tokens are claimed. More ${nextDaily()}.`),
					),
				);
				return;
			}

			if (sub === 'craft' && tier) {
				const { result, replayed } = await session.craft(player, interaction.id, tier);
				if (result.kind !== 'craft') throw Error('Unexpected receipt');
				if (!result.ok) {
					await interaction.editReply(post(craftRefusalText(result.reason, tier, result.dust)));
					return;
				}
				const reveal =
					`${userMention(player.userId)} crafted **${title(result.card.tier)} · ${escapeMarkdown(result.card.name)}** for ${result.cost} dust\n-# ` +
					['New card', escapeMarkdown(result.card.set), `${result.dust} dust left`].join(' · ') +
					(replayed ? " · Already crafted; you weren't charged again" : '');
				const image = await renderRewardCard(result.card).catch((error: unknown) => {
					pino.warn({ err: error }, 'RC Crate crafted card render failed');
					return undefined;
				});
				await interaction.editReply(post(reveal, rarityAccent(result.card.tier), image));
				return;
			}

			if (sub !== 'open') throw Error('Unknown RC Crate command');
			const outcome = await session.open(player, interaction.id);
			const result = outcome.receipt.result;
			if (result.kind !== 'open') throw Error('Unexpected receipt');
			if (!result.ok) {
				await interaction.editReply(post(tooPoor(result.balance, rules.openingCost)));
				return;
			}
			const who = userMention(player.userId);
			const details = [
				result.copies === 1 ? 'New card' : `Duplicate ×${result.copies} · +${result.dustGained} dust`,
				escapeMarkdown(result.card.set),
				`${tokens(result.balance)} left`,
			].join(' · ');
			const reveal =
				`${who} opened a crate: **${title(result.card.tier)} · ${escapeMarkdown(result.card.name)}**\n-# ${details}` +
				(outcome.receipt.replayed ? " · Already opened; you weren't charged again" : '');
			const accent = rarityAccent(result.card.tier);
			let image = outcome.media?.result;
			if (outcome.media) {
				try {
					await interaction.editReply(
						post(`${who} is opening a crate…`, ACCENT, {
							name: 'opening.webp',
							data: outcome.media.animation,
						}),
					);
					await setTimeout(outcome.media.durationMs + 1000);
				} catch (error) {
					image = undefined;
					pino.warn({ err: error }, 'RC Crate animation delivery failed; showing recorded result');
				}
			}
			try {
				await interaction.editReply(post(reveal, accent, image));
			} catch (error) {
				pino.warn({ err: error }, 'RC Crate reveal delivery failed');
				// The receipt is already committed. Never draw again for delivery.
				if (interaction.channel?.isSendable()) await interaction.channel.send(post(reveal, accent));
			}
		} catch (error) {
			pino.error({ err: error }, 'RC Crate command failed');
			try {
				await interaction.editReply(
					post(
						'Something went wrong. Check `/crate collection` to see whether it went through before trying again.',
					),
				);
			} catch (deliveryError) {
				pino.warn({ err: deliveryError }, 'RC Crate error reply failed');
			}
		} finally {
			releaseOpening?.();
		}
	}
}
