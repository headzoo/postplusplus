import { findLinks, replaceLinks } from './strip.links';

describe('strip.links', () => {
  describe('findLinks', () => {
    it('finds each link once, in text and in an href', () => {
      expect(
        findLinks(
          '<p>See <a href="https://a.com/one">https://a.com/one</a> and https://b.com/two</p>'
        )
      ).toEqual(['https://a.com/one', 'https://b.com/two']);
      expect(findLinks('no links here')).toEqual([]);
      expect(findLinks(undefined)).toEqual([]);
    });

    it('leaves out the punctuation after a link', () => {
      expect(findLinks('Go to https://a.com/one.')).toEqual([
        'https://a.com/one',
      ]);
      expect(findLinks('(see https://a.com/one)')).toEqual([
        'https://a.com/one',
      ]);
      expect(findLinks('https://a.com/wiki/Foo_(bar)')).toEqual([
        'https://a.com/wiki/Foo_(bar)',
      ]);
    });

    it('reads &amp; in editor HTML as &', () => {
      expect(findLinks('<p>https://a.com/one?x=1&amp;y=2</p>')).toEqual([
        'https://a.com/one?x=1&y=2',
      ]);
    });
  });

  describe('replaceLinks', () => {
    it('swaps a link in the text and in its href', () => {
      expect(
        replaceLinks(
          '<p><a href="https://a.com/one">https://a.com/one</a>.</p>',
          { 'https://a.com/one': 'https://a.com/go/abc' }
        )
      ).toBe('<p><a href="https://a.com/go/abc">https://a.com/go/abc</a>.</p>');
    });

    it('only swaps the whole link', () => {
      expect(
        replaceLinks('https://a.com/one https://a.com/one/two', {
          'https://a.com/one': 'https://a.com/go/abc',
        })
      ).toBe('https://a.com/go/abc https://a.com/one/two');
    });

    it('matches a link written with &amp; and leaves the rest alone', () => {
      expect(
        replaceLinks('<p>Tom &amp; Jerry: https://a.com/one?x=1&amp;y=2</p>', {
          'https://a.com/one?x=1&y=2': 'https://a.com/go/abc',
        })
      ).toBe('<p>Tom &amp; Jerry: https://a.com/go/abc</p>');
    });

    it('keeps a link it has no swap for', () => {
      expect(
        replaceLinks('https://b.com/two', { 'https://a.com/one': 'x' })
      ).toBe('https://b.com/two');
    });
  });
});
