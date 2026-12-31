import { SplatLabsProvider } from './splatlabs.provider';

describe('SplatLabsProvider', () => {
  const provider = new SplatLabsProvider();
  const env = { ...process.env };
  const fetchMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = fetchMock as any;
    process.env.SPLATLABS_ADMIN_URL = 'https://admin.example/';
    delete process.env.SPLATLABS_OAUTH_CLIENT_ID;
    process.env.SPLATLABS_ORG_IDS = 'org-a, org-b';
  });

  afterAll(() => {
    process.env = env;
  });

  it('is only for the organizations that are listed', async () => {
    await expect(provider.isAvailable('org-a')).resolves.toBe(true);
    await expect(provider.isAvailable('org-b')).resolves.toBe(true);
    await expect(provider.isAvailable('org-c')).resolves.toBe(false);
    await expect(provider.isAvailable('')).resolves.toBe(false);
  });

  it('is for nobody until organizations are listed', async () => {
    delete process.env.SPLATLABS_ORG_IDS;
    await expect(provider.isAvailable('org-a')).resolves.toBe(false);
  });

  it('is for nobody until the server knows where the admin is', async () => {
    delete process.env.SPLATLABS_ADMIN_URL;
    await expect(provider.isAvailable('org-a')).resolves.toBe(false);
  });

  it('is known to the admin without a client id or secret', async () => {
    const url = new URL(
      await provider.oauthUrl('https://app.example/back', {
        state: 'state-1',
        codeChallenge: 'challenge',
      })
    );

    expect(url.origin).toBe('https://admin.example');
    expect(url.searchParams.get('client_id')).toBe('postplusplus');
  });

  it('signs in with PKCE alone, without a secret', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'access',
        refresh_token: 'refresh',
        expires_in: 3600,
      }),
    });

    await provider.oauthTokens('code', {
      redirectUri: 'https://app.example/back',
      codeVerifier: 'verifier',
    });

    const [address, request] = fetchMock.mock.calls[0];
    expect(address).toBe('https://admin.example/api/auth/oauth2/token');
    expect(Object.fromEntries(request.body)).toEqual({
      grant_type: 'authorization_code',
      code: 'code',
      redirect_uri: 'https://app.example/back',
      code_verifier: 'verifier',
      client_id: 'postplusplus',
    });
  });

  it('sends the user to the admin with a PKCE challenge', async () => {
    const url = new URL(
      await provider.oauthUrl('https://app.example/back', {
        state: 'state-1',
        codeChallenge: 'challenge',
      })
    );

    expect(url.origin + url.pathname).toBe(
      'https://admin.example/api/auth/oauth2/authorize'
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'postplusplus',
      redirect_uri: 'https://app.example/back',
      scope: 'campaigns offline_access',
      state: 'state-1',
      code_challenge: 'challenge',
      code_challenge_method: 'S256',
    });
  });

  it('asks for one link for each source and hands it to every channel of that type', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        links: {
          instagram: { 'https://splatlabs.games/a': 'https://go/ig' },
          other: { 'https://splatlabs.games/a': 'https://go/other' },
        },
      }),
    });

    await expect(
      provider.campaignLinks('token', {
        campaignId: 'campaign-1',
        urls: ['https://splatlabs.games/a'],
        channels: ['instagram', 'instagram-standalone', 'lemmy'],
      })
    ).resolves.toEqual({
      links: {
        instagram: { 'https://splatlabs.games/a': 'https://go/ig' },
        'instagram-standalone': {
          'https://splatlabs.games/a': 'https://go/ig',
        },
        lemmy: { 'https://splatlabs.games/a': 'https://go/other' },
      },
    });

    const [address, request] = fetchMock.mock.calls[0];
    expect(address).toBe('https://admin.example/api/integration/v1/links');
    expect(request.headers.Authorization).toBe('Bearer token');
    expect(JSON.parse(request.body)).toEqual({
      campaignId: 'campaign-1',
      urls: ['https://splatlabs.games/a'],
      sources: ['instagram', 'other'],
    });
  });

  it("passes on the admin's reason when it refuses a link", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ message: 'There is no page at /nope.' }),
    });

    await expect(
      provider.campaignPrepare('token', {
        urls: ['https://splatlabs.games/nope'],
      })
    ).rejects.toMatchObject({ message: 'There is no page at /nope.' });
  });

  it('does not blame the connection when the admin is down', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 });
    await expect(provider.oauthRefresh('refresh')).rejects.toMatchObject({
      message: expect.stringContaining('Could not reach'),
    });

    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(provider.oauthRefresh('refresh')).rejects.toMatchObject({
      message: expect.stringContaining('Could not reach'),
    });
    await expect(provider.checkConnection('token')).resolves.toBe(false);
  });

  it('says to sign in again when the admin refuses the refresh token', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400 });
    await expect(provider.oauthRefresh('refresh')).rejects.toMatchObject({
      message: expect.stringContaining('sign in again'),
    });
  });

  it('says to sign in again when the admin no longer accepts the token', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({}),
    });

    await expect(
      provider.campaignPrepare('token', { urls: [] })
    ).rejects.toMatchObject({
      message: expect.stringContaining('sign in again'),
    });
  });
});
