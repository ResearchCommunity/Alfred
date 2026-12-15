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
import { CaseEconomy, RULES } from '../economy.ts';
import { DocumentPlayerStore } from '../economy-repository.ts';
import { CARDS, type Tier } from '../engine.ts';
import { PlaySession } from '../play-session.ts';
import { renderCaseOpening } from '../reward-card.ts';

const COLORS: Record<Tier, number> = {
	common: 0x8b98ad,
	uncommon: 0x4f8cff,
	rare: 0xb45cff,
	epic: 0xff6abe,
	legendary: 0xf7d04a,
};
const active = new Set<string>();
const MAX_OPENINGS = 2;
const PAGE_SIZE = 12;
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const embed = (heading: string, description: string, color = 0x8b5cf6): APIEmbed => ({
	author: { name: 'Albert the Dealer' },
	title: heading,
	description,
	color,
	footer: { text: 'RC Crate · Series 02 · Virtual Research Tokens' },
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
				.addSubcommand((s) => s.setName('open').setDescription('Open one crate for 50 RT'))
				.addSubcommand((s) => s.setName('daily').setDescription('Claim 500 RT for the current UTC day'))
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
		const key = player.guildId + ':' + player.userId;
		if (sub === 'open' && (active.has(key) || active.size >= MAX_OPENINGS)) {
			await interaction.reply({
				content: 'An opening is already in progress or the dealer is busy. No RT was spent.',
				flags: MessageFlags.Ephemeral,
			});
			return;
		}
		if (sub === 'open') active.add(key);
		try {
			// Never debit before Discord acknowledges the interaction.
			await interaction.deferReply(sub === 'open' ? {} : { flags: MessageFlags.Ephemeral });
		} catch (error) {
			if (sub === 'open') active.delete(key);
			pino.warn({ err: error }, 'RC Crate acknowledgement failed; action not started');
			return;
		}
		const session = new PlaySession(
			new CaseEconomy(new DocumentPlayerStore(db)),
			renderCaseOpening,
			(error) => pino.warn({ err: error }, 'RC Crate renderer failed'),
		);
		try {
			if (sub === 'odds') {
				const lines = session
					.odds()
					.map((t) => title(t.tier) + ': ' + (t.tierChance * 100).toFixed(0) + '% · ' + t.cards + ' cards');
				await interaction.editReply({
					embeds: [
						embed(
							'Opening odds',
							lines.join('\n') +
								'\n\nIndependent draws; each card within a tier is equally likely. The reel is illustrative, not a history of draws. Each crate costs 50 RT. Free tokens only; no cash value.',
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
				const owned = CARDS.filter((c) => view.copies[c.id]).toSorted((a, b) => a.name.localeCompare(b.name));
				const pages = Math.max(1, Math.ceil(owned.length / PAGE_SIZE));
				const page = Math.min(interaction.options.getInteger('page') ?? 1, pages);
				const lines = owned
					.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
					.map((c) => '**' + c.name + '** · ' + title(c.tier) + ' · ×' + view.copies[c.id]);
				await interaction.editReply({
					embeds: [
						embed(
							'Collection · ' + view.distinct + ' / ' + CARDS.length,
							(lines.join('\n') || 'No cards collected yet.') + '\n\nPage ' + page + ' / ' + pages,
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
								RULES.openingCost +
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
			const accent = COLORS[result.card.tier];
			let image = outcome.media?.result;
			if (outcome.media) {
				try {
					await interaction.editReply(
						openingPost(heading + '\n' + who + ' opened a crate (' + RULES.openingCost + ' RT)…', 0x8b5cf6, {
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
				if (interaction.channel?.isSendable())
					await interaction.channel.send(openingPost(reveal, accent));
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
			if (sub === 'open') active.delete(key);
		}
	}
}
