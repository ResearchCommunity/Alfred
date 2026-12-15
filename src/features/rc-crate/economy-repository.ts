// SPDX-License-Identifier: AGPL-3.0-only
// DocumentDB/Mongo wire protocol. Follows Alfred's optimistic version-check pattern.
import { MongoServerError, type Db } from 'mongodb';
import type { PlayerState, Store } from './economy.ts';

export const COLLECTION = 'research_case_players';
export class DocumentPlayerStore implements Store {
	private readonly db: Db;
	constructor(db: Db) {
		this.db = db;
	}
	private get players() {
		return this.db.collection<PlayerState>(COLLECTION);
	}
	load(id: string): Promise<PlayerState | null> {
		return this.players.findOne({ _id: id });
	}
	async commit(next: PlayerState, expectedVersion: number | null): Promise<boolean> {
		if (expectedVersion === null) {
			try {
				await this.players.insertOne(next);
				return true;
			} catch (error) {
				if (error instanceof MongoServerError && error.code === 11000) return false;
				throw error;
			}
		}
		const result = await this.players.replaceOne({ _id: next._id, version: expectedVersion }, next);
		return result.modifiedCount === 1;
	}
}
