import { ApplyOptions } from '@sapphire/decorators';
import { Events, Listener } from '@sapphire/framework';
import { ListUpdater } from '../lists.ts';

/** Loads the stored rule lists, downloads fresh ones, and does that again every `refreshHours` */
@ApplyOptions<Listener.Options>({ event: Events.ClientReady, once: true })
export class LinkCleanerListsListener extends Listener<typeof Events.ClientReady> {
	public override async run(): Promise<void> {
		const { config, db, pino } = this.container;
		const settings = config.linkCleaner;
		if (!settings.enabled) return;

		const logger = pino.child({ feature: 'link-cleaner' });
		const updater = new ListUpdater(db, settings, logger);
		try {
			await updater.loadStored();
			await updater.refresh();
		} catch (error) {
			logger.error({ err: error }, 'Loading the rule lists failed');
		}
		setInterval(() => {
			updater
				.refresh()
				.catch((error: unknown) => logger.error({ err: error }, 'Refreshing the rule lists failed'));
		}, settings.refreshHours * 3_600_000).unref();
	}
}
