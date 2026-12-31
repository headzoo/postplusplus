import { HttpException, HttpStatus } from '@nestjs/common';
import {
  ThirdParty,
  ThirdPartyAbstract,
  ThirdPartyOAuth,
  ThirdPartyOAuthTokens,
} from '@gitroom/nestjs-libraries/3rdparties/thirdparty.interface';

const SCOPE = 'campaigns offline_access';

// Where a link is posted, as the admin names it. A channel type the admin has
// no name for counts as "other".
const SOURCES: Record<string, string> = {
  x: 'x',
  bluesky: 'bluesky',
  facebook: 'facebook',
  instagram: 'instagram',
  'instagram-standalone': 'instagram',
  youtube: 'youtube',
  tiktok: 'tiktok',
  discord: 'discord',
  linkedin: 'linkedin',
  'linkedin-page': 'linkedin',
  threads: 'threads',
  reddit: 'reddit',
  pinterest: 'pinterest',
  mastodon: 'mastodon',
  telegram: 'telegram',
};

const sourceOf = (channelType: string) => SOURCES[channelType] || 'other';

const adminUrl = () =>
  (process.env.SPLATLABS_ADMIN_URL || '').replace(/\/$/, '');

const expired = () =>
  new HttpException(
    'The Splat Labs Admin connection has expired. Remove it in Settings, Integrations, then sign in again.',
    HttpStatus.BAD_REQUEST
  );

// The admin is down or did not answer: nothing is wrong with the connection
const unreachable = () =>
  new HttpException(
    'Could not reach Splat Labs Admin, try again.',
    HttpStatus.BAD_REQUEST
  );

// Exchanges a code or a refresh token for tokens at the admin
const token = async (
  params: Record<string, string>
): Promise<ThirdPartyOAuthTokens> => {
  const res = await fetch(`${adminUrl()}/api/auth/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...params,
      client_id: process.env.SPLATLABS_OAUTH_CLIENT_ID!,
      client_secret: process.env.SPLATLABS_OAUTH_CLIENT_SECRET!,
    }),
  }).catch(() => {
    throw unreachable();
  });

  if (res.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
    throw unreachable();
  }

  if (!res.ok) {
    throw expired();
  }

  const { access_token, refresh_token, expires_in } = await res.json();
  if (!access_token || !refresh_token) {
    throw expired();
  }

  return {
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt: Date.now() + (Number(expires_in) || 3600) * 1000,
  };
};

// One call to the admin's integration API, as the signed in admin
const call = async (accessToken: string, path: string, body: object) => {
  const res = await fetch(`${adminUrl()}/api/integration/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  }).catch(() => {
    throw unreachable();
  });

  if (res.status === HttpStatus.UNAUTHORIZED) {
    throw expired();
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new HttpException(
      json?.message || 'Splat Labs Admin could not do that, try again.',
      HttpStatus.BAD_REQUEST
    );
  }

  return json;
};

@ThirdParty({
  identifier: 'splatlabs',
  title: 'Splat Labs Admin',
  description:
    'Swap the splatlabs.games links in a post for campaign short links, one for each channel.',
  position: 'composer',
  auth: 'oauth',
  protectedLinks: ['https://splatlabs.games/go/'],
  fields: [],
})
export class SplatLabsProvider
  extends ThirdPartyAbstract
  implements ThirdPartyOAuth
{
  // Only for the organizations listed in SPLATLABS_ORG_IDS, on a server that
  // has the admin's address and OAuth client.
  async isAvailable(organizationId: string): Promise<boolean> {
    if (
      !adminUrl() ||
      !process.env.SPLATLABS_OAUTH_CLIENT_ID ||
      !process.env.SPLATLABS_OAUTH_CLIENT_SECRET
    ) {
      return false;
    }

    return (process.env.SPLATLABS_ORG_IDS || '')
      .split(',')
      .map((id) => id.trim())
      .includes(organizationId);
  }

  async oauthUrl(
    redirectUri: string,
    data: { state: string; codeChallenge: string }
  ): Promise<string> {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: process.env.SPLATLABS_OAUTH_CLIENT_ID!,
      redirect_uri: redirectUri,
      scope: SCOPE,
      state: data.state,
      code_challenge: data.codeChallenge,
      code_challenge_method: 'S256',
    });

    return `${adminUrl()}/api/auth/oauth2/authorize?${params.toString()}`;
  }

  async oauthTokens(
    code: string,
    data: { redirectUri: string; codeVerifier: string }
  ): Promise<ThirdPartyOAuthTokens> {
    return token({
      grant_type: 'authorization_code',
      code,
      redirect_uri: data.redirectUri,
      code_verifier: data.codeVerifier,
    }).catch(() => {
      throw new HttpException(
        'Could not sign in to Splat Labs Admin, try again.',
        HttpStatus.BAD_REQUEST
      );
    });
  }

  async oauthRefresh(refreshToken: string): Promise<ThirdPartyOAuthTokens> {
    return token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  async oauthRevoke(refreshToken: string): Promise<void> {
    await fetch(`${adminUrl()}/api/auth/oauth2/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: refreshToken,
        token_type_hint: 'refresh_token',
        client_id: process.env.SPLATLABS_OAUTH_CLIENT_ID!,
        client_secret: process.env.SPLATLABS_OAUTH_CLIENT_SECRET!,
      }),
    });
  }

  async checkConnection(
    accessToken: string
  ): Promise<false | { name: string; username: string; id: string }> {
    const res = await fetch(`${adminUrl()}/api/integration/v1/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }).catch(() => undefined);

    if (!res?.ok) {
      return false;
    }

    const { id, name } = await res.json();
    return { name, username: name, id };
  }

  async sendData(): Promise<string> {
    throw new Error('Splat Labs Admin does not support sendData');
  }

  // Checks every link is a page on the site and lists the campaigns
  async campaignPrepare(accessToken: string, data: { urls: string[] }) {
    return call(accessToken, 'prepare', { urls: data?.urls });
  }

  async campaignCreate(
    accessToken: string,
    data: {
      name: string;
      key: string;
      startsOn: string;
      endsOn?: string;
      description?: string;
    }
  ) {
    return call(accessToken, 'campaigns', {
      name: data?.name,
      key: data?.key,
      startsOn: data?.startsOn,
      endsOn: data?.endsOn,
      description: data?.description,
    });
  }

  // One short link for each link, for each type of channel the post goes to.
  // Channel types the admin calls the same thing share a link.
  async campaignLinks(
    accessToken: string,
    data: { campaignId: string; urls: string[]; channels: string[] }
  ): Promise<{ links: Record<string, Record<string, string>> }> {
    const channels = Array.isArray(data?.channels)
      ? data.channels.filter((channel) => typeof channel === 'string')
      : [];
    const { links } = await call(accessToken, 'links', {
      campaignId: data?.campaignId,
      urls: data?.urls,
      sources: [...new Set(channels.map(sourceOf))],
    });

    return {
      links: Object.fromEntries(
        channels.map((channel) => [channel, links[sourceOf(channel)] || {}])
      ),
    };
  }
}
