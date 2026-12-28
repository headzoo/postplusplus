import { DiscordProvider } from './discord.provider';

const MB = 1024 * 1024;

describe('Discord posts', () => {
  const send = async (sizes: Record<string, number>) => {
    const provider = new DiscordProvider() as any;
    provider.mediaSize = jest.fn(async (path: string) => sizes[path]);
    provider.mediaStream = jest.fn(async () => Buffer.from('file'));
    const post = jest.fn().mockResolvedValue({ data: { id: 'message' } });
    provider.getSsrfSafeAxios = () => ({ post });
    const [result] = await provider.post('server', 'token', [
      {
        id: 'post',
        message: 'A new video',
        settings: { channel: 'news' },
        media: Object.keys(sizes).map((path) => ({ path })),
      },
    ]);
    const [url, form] = post.mock.calls[0];
    const body = form.getBuffer().toString();
    return {
      result,
      url,
      body,
      payload: JSON.parse(body.match(/\{"content".*\}/)[0]),
    };
  };

  it('attaches files Discord takes', async () => {
    const { result, url, body, payload } = await send({
      'https://cdn.test/a.png': 2 * MB,
    });

    expect(url).toBe('https://discord.com/api/channels/news/messages');
    expect(payload.content).toBe('A new video');
    expect(payload.attachments).toHaveLength(1);
    expect(body).toContain('name="files[0]"; filename="a.png"');
    expect(result).toMatchObject({ postId: 'message', status: 'success' });
  });

  it('links to files over the limit and keeps the rest attached', async () => {
    const { body, payload } = await send({
      'https://cdn.test/big.mp4': 46 * MB,
      'https://cdn.test/a.png': 2 * MB,
    });

    expect(payload.content).toBe('A new video\nhttps://cdn.test/big.mp4');
    expect(payload.attachments).toEqual([
      expect.objectContaining({ id: 0, filename: 'a.png' }),
    ]);
    expect(body).not.toContain('filename="big.mp4"');
  });
});

describe('Discord bot picture', () => {
  it('is changed for one server', async () => {
    const provider = new DiscordProvider() as any;
    provider.fetch = jest.fn(async () => ({
      arrayBuffer: async () => Buffer.from('picture'),
      headers: new Headers({ 'content-type': 'image/png' }),
    }));

    await expect(
      provider.changeProfilePicture('server', 'token', 'https://cdn.test/a.png')
    ).resolves.toEqual({ url: 'https://cdn.test/a.png' });

    const [url, request] = provider.fetch.mock.calls[1];
    expect(url).toBe('https://discord.com/api/guilds/server/members/@me');
    expect(JSON.parse(request.body)).toEqual({
      avatar: `data:image/png;base64,${Buffer.from('picture').toString(
        'base64'
      )}`,
    });
  });

  it('is left alone when the bot has none', async () => {
    const provider = new DiscordProvider() as any;
    provider.fetch = jest.fn();

    await expect(
      provider.changeProfilePicture('server', 'token', '/no-picture.jpg')
    ).resolves.toEqual({ url: '' });
    expect(provider.fetch).not.toHaveBeenCalled();
  });
});
