import { BadRequestException } from '@nestjs/common';
import { parseSync, stringifySync } from 'subtitle';
import { decodeUtf8Fatal } from '@gitroom/nestjs-libraries/upload/context-document.upload.validation';
import { getSsrfSafeAxios } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

// The smallest caption limit of the networks we send captions to (Bluesky).
// Enforced at upload, so a file that is too big never waits until publishing
// to be found out.
export const CAPTIONS_MAX_BYTES = 20000;

// What a request may carry: a file shrinks when styles and notes are dropped.
export const CAPTIONS_UPLOAD_MAX_BYTES = 10 * CAPTIONS_MAX_BYTES;

// The parser only understands numeric cue ids and no STYLE / REGION blocks,
// which are all valid WebVTT. None of them reach the networks, so keep just
// the timing and text of every cue.
function onlyVttCues(content: string): string {
  return content
    .split(/\n{2,}/)
    .map((block) => block.split('\n'))
    .map((lines) => lines.slice(lines.findIndex((p) => p.includes('-->'))))
    .filter((lines) => lines[0]?.includes('-->'))
    .map((lines) => lines.join('\n'))
    .join('\n\n');
}

// Bold, italic and underline are the only tags both formats share.
function stripOtherTags(text: string): string {
  return text.replace(/<(?!\/?[biu]>)\/?(?:[a-z][^>]*|[\d:.]+)>/gi, '');
}

// The parser drops the rest of a cue when one of its lines starts with "NOTE",
// even "NOTEBOOK": hide those lines from it behind a private-use character.
const NOTE_GUARD = '\uE000';

function parseCaptions(content: string) {
  const text = content.replace(/\r\n?/g, '\n').trim();
  const isVtt = /^WEBVTT/.test(text);

  try {
    return parseSync(
      (isVtt ? onlyVttCues(text) : text).replace(/^NOTE/gm, `${NOTE_GUARD}NOTE`)
    )
      .flatMap((node) => (node.type === 'cue' ? [node] : []))
      .map((node) => {
        const cue = node.data.text.split(NOTE_GUARD).join('');
        return {
          ...node,
          data: {
            ...node.data,
            // & and < are markup in WebVTT but plain text in SRT
            text: isVtt
              ? cue
              : stripOtherTags(cue)
                  .replace(/&(?!#?\w+;)/g, '&amp;')
                  .replace(/<(?!\/?[biu]>)/g, '&lt;'),
          },
        };
      })
      .filter((node) => node.data.text.trim());
  } catch {
    throw new BadRequestException(
      'The captions could not be read. Upload a valid .srt or .vtt file.'
    );
  }
}

// Accepts SRT or WebVTT and always returns WebVTT written by us, so the
// uploaded bytes themselves are never stored or sent to a network.
export function toVttCaptions(buffer: Buffer): string {
  const cues = parseCaptions(decodeUtf8Fatal(buffer));
  if (!cues.length) {
    throw new BadRequestException('The captions file has no captions in it.');
  }

  const vtt = stringifySync(cues, { format: 'WebVTT' });
  if (Buffer.byteLength(vtt, 'utf8') > CAPTIONS_MAX_BYTES) {
    throw new BadRequestException(
      `The captions exceed the ${CAPTIONS_MAX_BYTES} byte limit.`
    );
  }

  return vtt;
}

export function toSrtCaptions(buffer: Buffer): string {
  return stringifySync(
    parseCaptions(toVttCaptions(buffer)).map((node) => ({
      ...node,
      data: {
        ...node.data,
        text: stripOtherTags(node.data.text)
          .replace(/&nbsp;/g, ' ')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&amp;/g, '&'),
      },
    })),
    { format: 'SRT' }
  );
}

// Used while publishing, so it must neither hang nor say why a host could not
// be reached: the path comes from the client and the error reaches the user.
export async function fetchCaptions(path: string): Promise<Buffer> {
  try {
    const { data } = await getSsrfSafeAxios().get(path, {
      responseType: 'arraybuffer',
      maxContentLength: CAPTIONS_UPLOAD_MAX_BYTES,
      signal: AbortSignal.timeout(15000),
    });
    return Buffer.from(data);
  } catch {
    throw new Error('The captions file could not be downloaded.');
  }
}

export function validateCaptionsUpload(
  file?: Pick<Express.Multer.File, 'buffer'>
): string {
  if (!file?.buffer || !Buffer.isBuffer(file.buffer)) {
    throw new BadRequestException('A .srt or .vtt captions file is required.');
  }

  return toVttCaptions(file.buffer);
}
