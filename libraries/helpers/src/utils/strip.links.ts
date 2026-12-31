// Keep this in sync with the URL detection used by the short linking service
export const urlRegex = () =>
  /(https?:\/\/(?:www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b(?:[-a-zA-Z0-9()@:%_\+.~#?&//=]*))/gm;

export function hasLinks(text?: string | null): boolean {
  return !!(text || '').match(urlRegex());
}

export function stripLinks(text?: string | null): string {
  return (
    (text || '')
      .replace(urlRegex(), '')
      // collapse the whitespace / empty anchor leftovers the removed link left behind
      .replace(/<a\b[^>]*>\s*<\/a>/gi, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/ +\n/g, '\n')
      .trim()
  );
}

// urlRegex for text that may be editor HTML, where "&" is written "&amp;"
const htmlUrlRegex = () =>
  /(https?:\/\/(?:www\.)?[-a-zA-Z0-9@:%._\+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b(?:&amp;|[-a-zA-Z0-9()@:%_\+.~#?&//=])*)/gm;

// Splits a match into the link a person meant and the punctuation after it:
// "https://a.com/b." is the link "https://a.com/b" and a full stop
const splitLink = (match: string) => {
  const end = match.includes('(') ? /\.+$/ : /[.)]+$/;
  const written = match.replace(end, '');
  return {
    link: written.replace(/&amp;/g, '&'),
    rest: match.slice(written.length),
  };
};

// The links in a text or in editor HTML, each one once
export function findLinks(text?: string | null): string[] {
  return [
    ...new Set(
      ((text || '').match(htmlUrlRegex()) || []).map(
        (match) => splitLink(match).link
      )
    ),
  ];
}

// Swaps links in a text or in editor HTML, also where a link is an href.
// A link that `replacements` does not have stays as it is.
export function replaceLinks(
  text: string,
  replacements: Record<string, string>
): string {
  return (text || '').replace(htmlUrlRegex(), (match) => {
    const { link, rest } = splitLink(match);
    const replacement = replacements[link];
    return replacement ? replacement.replace(/&/g, '&amp;') + rest : match;
  });
}
