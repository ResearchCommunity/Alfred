// SPDX-License-Identifier: AGPL-3.0-only
// RC Crate, a feature for Research Community's Alfred.
import { ApplyOptions } from '@sapphire/decorators';
import { Command } from '@sapphire/framework';
import {
	AttachmentBuilder,
	ContainerBuilder,
	escapeMarkdown,
	InteractionContextType,
	MediaGalleryBuilder,
	MediaGalleryItemBuilder,
	MessageFlags,
	TextDisplayBuilder,
	type APIEmbed,
	userMention,
} from 'discord.js';
import { setTimeout } from 'node:timers/promises';
import { CaseEconomy, economyRules } from '../economy.ts';
import { DocumentPlayerStore } from '../economy-repository.ts';
import { CARDS, TIERS } from '../engine.ts';
import { collectionPage, FAMILIES, PAGE_SIZE } from '../collection.ts';
import { OpeningQueue } from '../opening-queue.ts';
import { rarityAccent } from '../rarity-style.ts';
import { PlaySession } from '../play-session.ts';
import { renderCaseOpening } from '../reward-card.ts';

const openingQueue = new OpeningQueue();
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const embed = (heading: string, description: string, color = 0x8b5cf6): APIEmbed => ({
	author: { name: 'Albert the Dealer' },
	title: heading,
	description,
	color,
	footer: { text: 'RC Crate · Virtual Research Tokens' },
});

// Match Alfred's native wide Components V2 layout rather than a narrow legacy embed.
function openingPost(text: string, accent = 0x8b5cf6, image?: { name: string; data: Buffer }) {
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

@ApplyOptions<Command.Options>({ name: 'case', description: 'Open and collect RC Crate cards with Albert the Dealer' })
export class CaseCommand extends Command {
	public override registerApplicationCommands(registry: Command.Registry): void {
		if (!this.container.config.rcCrate) return;
		registry.registerChatInputCommand((builder) =>
			builder
				.setName(this.name)
				.setDescription(this.description)
				.setContexts(InteractionContextType.Guild)
				.addSubcommand((s) => s.setName('open').setDescription('Open one crate using Research Tokens'))
				.addSubcommand((s) => s.setName('daily').setDescription('Claim the daily Research Token allowance'))
				.addSubcommand((s) =>
					s.setName('balance').setDescription('Your Research Tokens and collection statistics'),
				)
				.addSubcommand((s) =>
					s.setName('odds').setDescription('See exact rarity probabilities and opening rules'),
				)
				.addSubcommand((s) =>
					s
						.setName('collection')
						.setDescription('Browse your collected cards')
						.addIntegerOption((o) =>
							o
								.setName('page')
								.setDescription('Collection page')
								.setMinValue(1)
								.setMaxValue(Math.ceil(CARDS.length / PAGE_SIZE)),
						)
						.addStringOption((o) =>
							o
								.setName('family')
								.setDescription('Filter by family')
								.addChoices(...FAMILIES.map((family) => ({ name: family, value: family }))),
						)
						.addStringOption((o) =>
							o
								.setName('rarity')
								.setDescription('Filter by rarity')
								.addChoices(...TIERS.map((tier) => ({ name: title(tier), value: tier }))),
						)
						.addStringOption((o) =>
							o
								.setName('scope')
								.setDescription('Owned, missing or complete catalogue')
								.addChoices(
									{ name: 'Owned', value: 'owned' },
									{ name: 'Missing', value: 'missing' },
									{ name: 'All', value: 'all' },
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
				content: 'RC Crate is not enabled in this channel.',
				flags: MessageFlags.Ephemeral,
			});
			return;
		}
		const sub = interaction.options.getSubcommand();
		const player = { guildId: interaction.guildId, userId: interaction.user.id };
		let releaseOpening: (() => void) | undefined;
		try {
			// Never debit before Discord acknowledges the interaction.
			await interaction.deferReply(sub === 'open' ? {} : { flags: MessageFlags.Ephemeral });
		} catch (error) {
			pino.warn({ err: error }, 'RC Crate acknowledgement failed; action not started');
			return;
		}
		try {
			const rules = economyRules({
				startingBalance: cfg.startingBalance,
				dailyAllowance: cfg.dailyAllowance,
				openingCost: cfg.openingCost,
			});
			if (sub === 'open') {
				releaseOpening = await openingQueue.acquire(cfg.maxQueuedOpenings, cfg.queueWaitSeconds * 1000);
				if (!releaseOpening) {
					await interaction.editReply({
						content: 'The opening queue is full or your request expired. No RT was spent.',
					});
					return;
				}
			}
			const session = new PlaySession(
				new CaseEconomy(new DocumentPlayerStore(db), Date.now, undefined, rules),
				renderCaseOpening,
				(error) => pino.warn({ err: error }, 'RC Crate renderer failed'),
			);
			if (sub === 'odds') {
				const lines = session
					.odds()
					.map((t) => title(t.tier) + ': ' + (t.tierChance * 100).toFixed(0) + '% · ' + t.cards + ' cards');
				await interaction.editReply({
					embeds: [
						embed(
							'Opening odds',
							lines.join('\n') +
								'\n\nIndependent draws; each card within a tier is equally likely. The reel is illustrative, not a history of draws. Each crate costs ' +
								rules.openingCost +
								' RT. Free tokens only; no cash value.',
						),
					],
				});
				return;
			}
			if (sub === 'daily') {
				const { result } = await session.daily(player, interaction.id);
				if (result.kind !== 'daily') throw Error('Unexpected receipt');
				await interaction.editReply({
					embeds: [
						embed(
							result.ok ? 'Daily allowance claimed' : 'Already claimed today',
							(result.ok
								? '+' + result.granted + ' RT. '
								: 'The starting allowance counts as day one. ') +
								'Balance: ' +
								result.balance +
								' RT.',
						),
					],
				});
				return;
			}
			if (sub === 'balance' || sub === 'collection') {
				const view = await session.balance(player);
				if (sub === 'balance') {
					await interaction.editReply({
						embeds: [
							embed(
								'Your wallet',
								view.balance +
									' RT\n' +
									view.affordableOpenings +
									' available openings\n' +
									view.distinct +
									' / ' +
									CARDS.length +
									' distinct cards\n' +
									view.total +
									' lifetime openings\nDaily: ' +
									(view.dailyAvailable ? 'available' : 'claimed'),
							),
						],
					});
					return;
				}
				const family = interaction.options.getString('family') ?? undefined;
				const rawTier = interaction.options.getString('rarity');
				const tier = TIERS.find((value) => value === rawTier);
				const rawScope = interaction.options.getString('scope');
				const scope = (['owned', 'missing', 'all'] as const).find((value) => value === rawScope);
				if ((rawTier !== null && !tier) || (rawScope !== null && !scope))
					throw Error('Invalid collection filter');
				const result = collectionPage(view.copies, {
					family,
					tier,
					scope,
					page: interaction.options.getInteger('page') ?? 1,
				});
				const filters = [family && escapeMarkdown(family), tier && title(tier), title(result.scope)]
					.filter(Boolean)
					.join(' · ');
				const lines = result.items.map(
					({ card, copies }) =>
						'\x60' +
						String(card.id + 1).padStart(3, '0') +
						'\x60 **' +
						escapeMarkdown(card.name) +
						'** · ' +
						title(card.tier) +
						' · ' +
						(copies ? '×' + copies : 'Not collected'),
				);
				await interaction.editReply({
					embeds: [
						embed(
							'Collection · ' + result.owned + ' / ' + result.possible,
							filters +
								'\n' +
								result.copies +
								' copies in selection · ' +
								result.total +
								' matching cards\n\n' +
								(lines.join('\n') || 'No cards match this selection.') +
								'\n\nPage ' +
								result.page +
								' / ' +
								result.pages,
						),
					],
				});
				return;
			}
			if (sub !== 'open') throw Error('Unknown RC Crate command');
			const outcome = await session.open(player, interaction.id);
			const result = outcome.receipt.result;
			if (result.kind !== 'open') throw Error('Unexpected receipt');
			if (!result.ok) {
				await interaction.editReply({
					embeds: [
						embed(
							'Not enough RT',
							'Balance: ' +
								result.balance +
								' RT. One opening costs ' +
								rules.openingCost +
								' RT. No card awarded.',
						),
					],
				});
				return;
			}
			const who = userMention(player.userId);
			const heading = '**Albert the Dealer · RC Crate**';
			const rarity = title(result.card.tier);
			const card = escapeMarkdown(result.card.name);
			const details = [
				result.copies === 1 ? 'New card' : 'Copy ×' + result.copies,
				escapeMarkdown(result.card.set),
				'Balance: ' + result.balance + ' RT',
			].join(' · ');
			const reveal =
				heading +
				'\n' +
				who +
				' opened a crate (' +
				result.cost +
				' RT). **' +
				rarity +
				' · ' +
				card +
				'**\n-# ' +
				details +
				(outcome.receipt.replayed ? ' · Recorded result; no additional charge' : '');
			const accent = rarityAccent(result.card.tier);
			let image = outcome.media?.result;
			if (outcome.media) {
				try {
					await interaction.editReply(
						openingPost(heading + '\n' + who + ' opened a crate (' + result.cost + ' RT)…', 0x8b5cf6, {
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
				await interaction.editReply(openingPost(reveal, accent, image));
			} catch (error) {
				pino.warn({ err: error }, 'RC Crate reveal delivery failed');
				// The receipt is already committed. Never draw again for delivery.
				if (interaction.channel?.isSendable()) await interaction.channel.send(openingPost(reveal, accent));
			}
		} catch (error) {
			pino.error({ err: error }, 'RC Crate command failed');
			try {
				const message =
					'The request could not be completed. Check /case balance and /case collection before opening again.';
				if (sub === 'open') await interaction.editReply(openingPost(message));
				else await interaction.editReply({ content: message, embeds: [], attachments: [] });
			} catch (deliveryError) {
				pino.warn({ err: deliveryError }, 'RC Crate error reply failed');
			}
		} finally {
			releaseOpening?.();
		}
	}
}
