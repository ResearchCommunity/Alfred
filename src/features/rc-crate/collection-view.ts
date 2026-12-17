// SPDX-License-Identifier: AGPL-3.0-only
// The messages of /crate collection: an overview, and binder pages one family at a time.
import {
	ActionRowBuilder,
	AttachmentBuilder,
	ButtonBuilder,
	ButtonStyle,
	ContainerBuilder,
	escapeMarkdown,
	MediaGalleryBuilder,
	MediaGalleryItemBuilder,
	MessageFlags,
	SeparatorBuilder,
	StringSelectMenuBuilder,
	StringSelectMenuOptionBuilder,
	TextDisplayBuilder,
} from 'discord.js';
import { renderBinderPage } from './binder.ts';
import { binderPage, FAMILIES, overview, type Progress } from './collection.ts';
import { familyTheme } from './reward-card.ts';

type Copies = Readonly<Record<string, number>>;

// --- Custom IDs: all the state lives in the ID, so a message keeps working after a restart --------

const PREFIX = 'rcc:';
const OVERVIEW = `${PREFIX}o`;
const FAMILY_MENU = `${PREFIX}s`;
const pageId = (familyIndex: number, page: number) => `${PREFIX}f:${familyIndex}:${page}`;

export type CollectionAction = { view: 'overview' } | { view: 'binder'; family: number; page: number };

export const isCollectionId = (customId: string) => customId.startsWith(PREFIX);

/** A family index from an ID or a menu value, or null if it isn't one */
function asIndex(text: string | undefined): number | null {
	const n = Number(text);
	return text !== undefined && Number.isInteger(n) && n >= 0 && n < FAMILIES.length ? n : null;
}

/** What a click on one of these components asks for; null for an ID that isn't ours or is malformed */
export function parseCollectionAction(customId: string, values: readonly string[] = []): CollectionAction | null {
	if (customId === OVERVIEW) return { view: 'overview' };
	if (customId === FAMILY_MENU) {
		const family = asIndex(values[0]);
		return family === null ? null : { view: 'binder', family, page: 1 };
	}
	const match = /^rcc:f:(\d+):(\d+)$/.exec(customId);
	if (!match) return null;
	const family = asIndex(match[1]);
	return family === null ? null : { view: 'binder', family, page: Number(match[2]) };
}

// --- Shared pieces -------------------------------------------------------------------------------

const DEFAULT_ACCENT = 0x8b5cf6;
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const percent = ({ owned, possible }: Progress) => (possible === 0 ? 0 : Math.floor((owned / possible) * 100));

/** A fixed-width bar that is only empty at none and only full at all */
function bar({ owned, possible }: Progress, width: number): string {
	const filled =
		owned >= possible
			? width
			: owned === 0
				? 0
				: Math.min(width - 1, Math.max(1, Math.round((owned / possible) * width)));
	return '█'.repeat(filled) + '░'.repeat(width - filled);
}

const text = (content: string) => new TextDisplayBuilder().setContent(content);

function familyMenu(placeholder: string, progress?: ReadonlyArray<Progress>) {
	return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
		new StringSelectMenuBuilder()
			.setCustomId(FAMILY_MENU)
			.setPlaceholder(placeholder)
			.addOptions(
				FAMILIES.map((family, i) => {
					const option = new StringSelectMenuOptionBuilder().setLabel(family).setValue(String(i));
					const p = progress?.[i];
					return p ? option.setDescription(`${p.owned} / ${p.possible} · ${percent(p)}%`) : option;
				}),
			),
	);
}

const post = (container: ContainerBuilder, files: AttachmentBuilder[] = []) => ({
	components: [container],
	flags: MessageFlags.IsComponentsV2 as const,
	allowedMentions: { parse: [] as [] },
	files,
	attachments: [],
});

// --- Overview ------------------------------------------------------------------------------------

export function overviewPost(copies: Copies, dust = 0) {
	const view = overview(copies);
	const nameWidth = Math.max(...view.families.map((family) => family.name.length));
	const row = (name: string, progress: Progress, width: number) =>
		`${name.padEnd(width)} ${bar(progress, 8)} ${String(progress.owned).padStart(3)} / ${progress.possible}`;
	const container = new ContainerBuilder()
		.setAccentColor(DEFAULT_ACCENT)
		.addTextDisplayComponents(
			text(
				`## Your collection\n\`${bar(view, 16)}\` **${view.owned} / ${view.possible}** cards · ${percent(view)}%\n` +
					`${view.copies} copies · ${view.copies - view.owned} duplicates · ${dust} dust` +
					(view.owned === 0 ? '\nNothing collected yet. Open a crate with `/crate open`.' : ''),
			),
		)
		.addSeparatorComponents(new SeparatorBuilder())
		.addTextDisplayComponents(
			text(`**Families**\n\`\`\`\n${view.families.map((f) => row(f.name, f, nameWidth)).join('\n')}\n\`\`\``),
		)
		.addTextDisplayComponents(
			text(`**Rarities**\n\`\`\`\n${view.tiers.map((t) => row(title(t.tier), t, 9)).join('\n')}\n\`\`\``),
		)
		.addActionRowComponents(familyMenu('Open a family binder…', view.families));
	return post(container);
}

// --- Binder --------------------------------------------------------------------------------------

export async function binderPost(copies: Copies, familyIndex: number, page: number) {
	const view = binderPage(copies, familyIndex, page);
	const image = new AttachmentBuilder(await renderBinderPage(view.slots), { name: 'binder.png' });
	const alt = view.slots
		.map(
			({ card, copies: held }) =>
				`${String(card.id + 1).padStart(3, '0')} ${card.name}${held > 0 ? '' : ' (missing)'}`,
		)
		.join(', ')
		.slice(0, 1000);
	const navigation = new ActionRowBuilder<ButtonBuilder>().addComponents(
		new ButtonBuilder()
			.setCustomId(pageId(familyIndex, view.page - 1))
			.setLabel('◀ Prev')
			.setStyle(ButtonStyle.Secondary)
			.setDisabled(view.page <= 1),
		new ButtonBuilder()
			.setCustomId(`${PREFIX}page`)
			.setLabel(`${view.page} / ${view.pages}`)
			.setStyle(ButtonStyle.Secondary)
			.setDisabled(true),
		new ButtonBuilder()
			.setCustomId(pageId(familyIndex, view.page + 1))
			.setLabel('Next ▶')
			.setStyle(ButtonStyle.Secondary)
			.setDisabled(view.page >= view.pages),
		new ButtonBuilder().setCustomId(OVERVIEW).setLabel('Overview').setStyle(ButtonStyle.Primary),
	);
	const container = new ContainerBuilder()
		.setAccentColor(Number.parseInt(familyTheme(view.family).ink.slice(1), 16))
		.addTextDisplayComponents(
			text(`### ${escapeMarkdown(view.family)}\n${view.owned} / ${view.possible} collected · ${percent(view)}%`),
		)
		.addMediaGalleryComponents(
			new MediaGalleryBuilder().addItems(
				new MediaGalleryItemBuilder().setURL('attachment://binder.png').setDescription(alt),
			),
		)
		.addTextDisplayComponents(
			text("-# Dashed slots are cards you don't have yet. ×N shows how many copies you have."),
		)
		.addActionRowComponents(navigation)
		.addActionRowComponents(familyMenu('Switch family…'));
	return post(container, [image]);
}
