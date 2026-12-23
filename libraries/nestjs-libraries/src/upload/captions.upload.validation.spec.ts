import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import {
  CAPTIONS_MAX_BYTES,
  fetchCaptions,
  toSrtCaptions,
  toVttCaptions,
  validateCaptionsUpload,
} from '@gitroom/nestjs-libraries/upload/captions.upload.validation';
import { MediaDto } from '@gitroom/nestjs-libraries/dtos/media/media.dto';

const srt = `1\r
00:00:00,600 --> 00:00:03,700\r
Hello there!\r
\r
2\r
00:00:03,800 --> 00:00:06,300\r
Two lines\r
of text\r
`;

describe('captions upload validation', () => {
  it('rewrites SRT as WebVTT', () => {
    expect(toVttCaptions(Buffer.from(srt))).toBe(
      'WEBVTT\n\n1\n00:00:00.600 --> 00:00:03.700\nHello there!\n\n2\n00:00:03.800 --> 00:00:06.300\nTwo lines\nof text\n'
    );
  });

  it('reads WebVTT with a byte order mark, styles, notes and named cues', () => {
    const vtt =
      '\uFEFFWEBVTT - title\nKind: captions\n\nSTYLE\n::cue { color: red }\n\nNOTE made by hand\n\nintro\n00:00.600 --> 00:03.700 align:start\n<v Bob>Hello <b>there</b>!\n\n00:03.800 --> 00:06.300\nBye\n';

    const clean = toVttCaptions(Buffer.from(vtt));
    expect(clean).toContain('00:00:00.600 --> 00:00:03.700 align:start');
    expect(clean).toContain('<v Bob>Hello <b>there</b>!');
    expect(clean).not.toMatch(/STYLE|NOTE|intro|title/);

    expect(toSrtCaptions(Buffer.from(vtt))).toBe(
      '1\n00:00:00,600 --> 00:00:03,700\nHello <b>there</b>!\n\n2\n00:00:03,800 --> 00:00:06,300\nBye\n'
    );
  });

  it.each([
    ['web page', '<html><script>alert(1)</script></html>', 'could not be read'],
    ['empty file', '', 'no captions in it'],
    ['WebVTT without cues', 'WEBVTT\n\nNOTE nothing here\n', 'no captions'],
  ])('rejects a %s', (_name, content, message) => {
    expect(() => toVttCaptions(Buffer.from(content))).toThrow(message);
  });

  it('rejects text that is not UTF-8, files that are too big and no file', () => {
    expect(() => toVttCaptions(Buffer.from([0xff, 0xfe, 0x31]))).toThrow(
      'valid UTF-8'
    );
    expect(() =>
      toVttCaptions(
        Buffer.from(
          `1\n00:00:00,000 --> 00:00:01,000\n${'a'.repeat(CAPTIONS_MAX_BYTES)}`
        )
      )
    ).toThrow('byte limit');
    expect(() => validateCaptionsUpload(undefined)).toThrow('is required');
  });
});

describe('captions text', () => {
  const cue = (text: string) =>
    Buffer.from(`1\n00:00:00,000 --> 00:00:01,000\n${text}\n`);

  it('keeps lines that start with NOTE', () => {
    expect(toVttCaptions(cue('He said\nNOTEBOOKS are cheap'))).toContain(
      'He said\nNOTEBOOKS are cheap'
    );
  });

  it('escapes plain SRT text for WebVTT and gives it back for SRT', () => {
    const text = 'Q&A: 1 < 2, I <3 <i>you</i>';
    expect(toVttCaptions(cue(`<font color="red">${text}</font>`))).toContain(
      'Q&amp;A: 1 &lt; 2, I &lt;3 <i>you</i>'
    );
    expect(toSrtCaptions(cue(text))).toContain(text);
  });
});

describe('fetchCaptions', () => {
  it('refuses internal addresses without saying why', async () => {
    await expect(fetchCaptions('http://127.0.0.1:1/a.vtt')).rejects.toThrow(
      'The captions file could not be downloaded.'
    );
    await expect(fetchCaptions('/etc/hostname.vtt')).rejects.toThrow(
      'The captions file could not be downloaded.'
    );
  });
});

describe('MediaDto captions', () => {
  const check = (captions: unknown) =>
    validate(
      plainToInstance(MediaDto, {
        id: 'media',
        path: 'https://cdn.example.com/video.mp4',
        captions,
      })
    );

  it('accepts a .vtt path with a two-letter language, or no captions', async () => {
    const path = 'https://cdn.example.com/captions.vtt';
    await expect(check({ path, language: 'en' })).resolves.toEqual([]);
    await expect(check(null)).resolves.toEqual([]);
    await expect(check(undefined)).resolves.toEqual([]);
  });

  it('rejects other files and languages', async () => {
    const path = 'https://cdn.example.com/captions.vtt';
    await expect(check({ path, language: 'en-US' })).resolves.toHaveLength(1);
    await expect(
      check({ path: 'https://cdn.example.com/page.html', language: 'en' })
    ).resolves.toHaveLength(1);
    await expect(check('captions.vtt')).resolves.toHaveLength(1);
  });
});
