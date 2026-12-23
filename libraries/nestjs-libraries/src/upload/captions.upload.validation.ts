import { BadRequestException } from '@nestjs/common';
import { parseSync, stringifySync } from 'subtitle';
import { decodeUtf8Fatal } from '@gitroom/nestjs-libraries/upload/context-document.upload.validation';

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

function parseCaptions(content: string) {
  const text = content.replace(/\r\n?/g, '\n').trim();

  try {
    return parseSync(/^WEBVTT/.test(text) ? onlyVttCues(text) : text).filter(
      (node) => node.type === 'cue' && node.data.text.trim()
    );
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
  // SRT only knows bold, italic and underline tags.
  return stringifySync(
    parseCaptions(toVttCaptions(buffer)).map((node) =>
      node.type === 'cue'
        ? {
            ...node,
            data: {
              ...node.data,
              text: node.data.text.replace(/<(?!\/?[biu]>)[^>]*>/g, ''),
            },
          }
        : node
    ),
    { format: 'SRT' }
  );
}

export function validateCaptionsUpload(
  file?: Pick<Express.Multer.File, 'buffer'>
): string {
  if (!file?.buffer || !Buffer.isBuffer(file.buffer)) {
    throw new BadRequestException('A .srt or .vtt captions file is required.');
  }

  return toVttCaptions(file.buffer);
}
