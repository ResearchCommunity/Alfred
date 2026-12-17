// SPDX-License-Identifier: AGPL-3.0-only
import { ApplyOptions } from '@sapphire/decorators';
import { InteractionHandler, InteractionHandlerTypes } from '@sapphire/framework';
import { type ButtonInteraction, channelMention, MessageFlags, type StringSelectMenuInteraction } from 'discord.js';
import { binderPost, isCollectionId, overviewPost, parseCollectionAction } from '../collection-view.ts';
import { CrateEconomy, economyRules } from '../economy.ts';
import { DocumentPlayerStore } from '../economy-repository.ts';

/** The buttons and the family menu of /crate collection. The message is ephemeral: only its owner can click */
@ApplyOptions<InteractionHandler.Options>({ interactionHandlerType: InteractionHandlerTypes.MessageComponent })
export class CrateCollectionHandler extends InteractionHandler {
	public override parse(interaction: ButtonInteraction | StringSelectMenuInteraction) {
		return isCollectionId(interaction.customId) ? this.some() : this.none();
	}

	public override async run(interaction: ButtonInteraction | StringSelectMenuInteraction): Promise<void> {
		const { config, db, pino } = this.container;
		const cfg = config.rcCrate;
		if (!cfg || interaction.guildId !== config.guildId || interaction.channelId !== cfg.channelId) {
			await interaction.reply({
				content: cfg ? `RC Crate is played in ${channelMention(cfg.channelId)}.` : 'RC Crate is turned off.',
				flags: MessageFlags.Ephemeral,
			});
			return;
		}
		// Rendering a page can take a moment, and Discord only waits 3 seconds for an answer
		await interaction.deferUpdate();
		try {
			const action = parseCollectionAction(
				interaction.customId,
				interaction.isStringSelectMenu() ? interaction.values : [],
			);
			const economy = new CrateEconomy(
				new DocumentPlayerStore(db),
				Date.now,
				undefined,
				economyRules({
					startingBalance: cfg.startingBalance,
					dailyAllowance: cfg.dailyAllowance,
					openingCost: cfg.openingCost,
				}),
			);
			const { copies, dust } = await economy.view({ guildId: interaction.guildId, userId: interaction.user.id });
			await interaction.editReply(
				action?.view === 'binder'
					? await binderPost(copies, action.family, action.page)
					: overviewPost(copies, dust),
			);
		} catch (error) {
			pino.warn({ err: error }, 'RC Crate collection navigation failed');
			await interaction
				.followUp({ content: "Couldn't load your collection. Try again.", flags: MessageFlags.Ephemeral })
				.catch(() => undefined);
		}
	}
}
