# ClearURLs rules

`clearurls.json` is a snapshot of the [ClearURLs](https://github.com/ClearURLs/Rules) ruleset,
licensed under the [GNU LGPL-3.0](https://github.com/ClearURLs/Rules/blob/master/LICENSE).

The bot downloads its rule lists at runtime (`linkCleaner.lists` in the config, see `../lists.ts`)
and keeps the last good copies in the database. This snapshot is only the fallback for a first
start without internet. Refresh it now and then with `yarn rules:update`.
