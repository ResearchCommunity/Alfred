import { describe, expect, it } from 'vitest';
import { applyAdblock, indexAdblock, parseAdblock } from '../../src/features/link-cleaner/adblock.ts';

const clean = (list: string, url: string) => applyAdblock(url, url, indexAdblock([parseAdblock(list)]));

describe('adblock removeparam rules', () => {
	it.each([
		[
			'||instagram.com^$removeparam=igsi',
			'https://www.instagram.com/p/x/?igsi=1&a=2',
			'https://www.instagram.com/p/x/?a=2',
		],
		[
			'$removeparam=igshid,domain=instagram.com|threads.com',
			'https://threads.com/t?igshid=1',
			'https://threads.com/t',
		],
		[
			'$removeparam=_nc_cat,domain=~instagram.com',
			'https://scontent.example/v?_nc_cat=1',
			'https://scontent.example/v',
		],
		[
			'$removeparam=_nc_cat,domain=~instagram.com',
			'https://instagram.com/v?_nc_cat=1',
			'https://instagram.com/v?_nc_cat=1',
		],
		[
			'$doc,removeparam=source,domain=brownells.*',
			'https://www.brownells.co.uk/x?source=a',
			'https://www.brownells.co.uk/x',
		],
		[
			'$removeparam=source,denyallow=googlevideo.com,domain=youtube.com|googlevideo.com',
			'https://r1.googlevideo.com/v?source=a',
			'https://r1.googlevideo.com/v?source=a',
		],
		// a comma inside the regex must not split the options
		['$removeparam=/^(utm|ref){1,2}_/', 'https://e.com/?utm_x=1&k=2', 'https://e.com/?k=2'],
		// regex values are matched against key=value
		['||e.com^$removeparam=/^id=tracking/', 'https://e.com/?id=tracking1&id=7', 'https://e.com/?id=7'],
		// only for other request types: a posted link is a document
		['$xhr,removeparam=foo', 'https://e.com/?foo=1', 'https://e.com/?foo=1'],
		['$~xhr,removeparam=foo', 'https://e.com/?foo=1', 'https://e.com/'],
		// unknown options skip the rule
		['$removeparam=foo,important', 'https://e.com/?foo=1', 'https://e.com/?foo=1'],
		// removing everything everywhere is never allowed
		['$removeparam', 'https://e.com/?a=1', 'https://e.com/?a=1'],
		['||tracker.example^$removeparam', 'https://tracker.example/x?a=1&b=2', 'https://tracker.example/x'],
		['$removeparam=~keep', 'https://e.com/?x=1', 'https://e.com/?x=1'],
		['||e.com^$removeparam=a\n@@||e.com/keep^$removeparam=a', 'https://e.com/keep?a=1', 'https://e.com/keep?a=1'],
		['||e.com^$removeparam=a\n@@||e.com/keep^$removeparam=a', 'https://e.com/other?a=1', 'https://e.com/other'],
		// a `$` inside a regex pattern
		['/e\\.com\\/x$/$removeparam=a', 'https://e.com/x?a=1', 'https://e.com/x?a=1'],
		// fragments are left alone
		['||e.com^$removeparam=a', 'https://e.com/?a=1#a=2', 'https://e.com/#a=2'],
	])('%s: %s', (list, input, expected) => {
		expect(clean(list, input)).toBe(expected);
	});

	it('ignores everything that is not a removeparam rule', () => {
		expect(parseAdblock('! comment\nexample.com##.ad\n||e.com^$redirect=noop\n||ads.example^').count).toBe(0);
	});

	it('lets an exception from one list cancel a rule from another', () => {
		const index = indexAdblock([parseAdblock('||s.com^$removeparam=a'), parseAdblock('@@||s.com^$removeparam')]);
		expect(applyAdblock('https://s.com/?a=1', 'https://s.com/?a=1', index)).toBe('https://s.com/?a=1');
	});

	it('matches rules against the alias URL but edits the real one', () => {
		const index = indexAdblock([parseAdblock('||instagram.com^$removeparam=igsi')]);
		expect(applyAdblock('https://fxinstagram.com/p/?igsi=1', 'https://instagram.com/p/?igsi=1', index)).toBe(
			'https://fxinstagram.com/p/',
		);
	});
});
