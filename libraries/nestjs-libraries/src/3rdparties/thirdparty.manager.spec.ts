import 'reflect-metadata';

jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/third-party/third-party.service',
  () => ({
    ThirdPartyService: class ThirdPartyService {},
  })
);

// Stored keys are encrypted; here they are kept as they are
jest.mock('@gitroom/helpers/auth/auth.service', () => ({
  AuthService: { fixedDecryption: (value: string) => value },
}));

jest.mock('@gitroom/helpers/utils/timer', () => ({
  timer: () => Promise.resolve(),
}));

const redis = {
  set: jest.fn(),
  del: jest.fn(),
};
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {
    set: (...args: unknown[]) => redis.set(...args),
    del: (...args: unknown[]) => redis.del(...args),
  },
}));

import { HttpException } from '@nestjs/common';
import { ThirdPartyAbstract } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.interface';
import { ThirdPartyManager } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.manager';

describe('ThirdPartyManager', () => {
  class SignsIn {}
  class HasKey {}
  const signsIn = {
    isAvailable: jest.fn(),
    oauthRefresh: jest.fn(),
    oauthRevoke: jest.fn(),
    campaignPrepare: jest.fn(),
  };
  const service = {
    getIntegrationById: jest.fn(),
    updateApiKey: jest.fn(),
    deleteIntegration: jest.fn(),
  };
  const moduleRef = {
    get: (target: unknown) => (target === SignsIn ? signsIn : {}),
  };
  const manager = new ThirdPartyManager(moduleRef as any, service as any);
  const registered = Reflect.getMetadata('third:party', ThirdPartyAbstract);
  const tokens = (accessToken: string, expiresAt: number) =>
    JSON.stringify({
      accessToken,
      refreshToken: `${accessToken}-r`,
      expiresAt,
    });
  const saved = (apiKey: string) => ({
    id: 'saved-1',
    identifier: 'signs-in',
    apiKey,
  });
  const soon = () => Date.now() + 10 * 1000;
  const later = () => Date.now() + 60 * 60 * 1000;

  beforeAll(() => {
    Reflect.defineMetadata(
      'third:party',
      [
        { identifier: 'signs-in', auth: 'oauth', target: SignsIn },
        { identifier: 'has-key', target: HasKey },
      ],
      ThirdPartyAbstract
    );
  });

  afterAll(() => {
    Reflect.defineMetadata('third:party', registered, ThirdPartyAbstract);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    signsIn.isAvailable.mockResolvedValue(true);
    redis.set.mockResolvedValue('OK');
  });

  it('lists only the third parties the organization can use', async () => {
    signsIn.isAvailable.mockResolvedValue(false);

    await expect(manager.getAllThirdParties('org-a')).resolves.toEqual([
      expect.objectContaining({ identifier: 'has-key' }),
    ]);
    expect(signsIn.isAvailable).toHaveBeenCalledWith('org-a');
  });

  it('keeps what a third party needs for itself out of reach', () => {
    expect(manager.canCall('signs-in', 'campaignPrepare')).toBe(true);
    expect(manager.canCall('signs-in', 'oauthRefresh')).toBe(false);
    expect(manager.canCall('signs-in', 'isAvailable')).toBe(false);
    expect(manager.canCall('signs-in', 'constructor')).toBe(false);
    expect(manager.canCall('signs-in', 'missing')).toBe(false);
    expect(manager.canCall('missing', 'campaignPrepare')).toBe(false);
  });

  it('hands an API key over as it is', async () => {
    await expect(
      manager.getApiKey('org-a', {
        id: 'saved-2',
        identifier: 'has-key',
        apiKey: 'key',
      })
    ).resolves.toBe('key');
  });

  it('stops working for an organization that may no longer use it', async () => {
    signsIn.isAvailable.mockResolvedValue(false);

    await expect(
      manager.getApiKey('org-a', saved(tokens('a', later())))
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('uses an access token that still works', async () => {
    await expect(
      manager.getApiKey('org-a', saved(tokens('a', later())))
    ).resolves.toBe('a');
    expect(signsIn.oauthRefresh).not.toHaveBeenCalled();
  });

  it('renews a token that is about to run out and saves the new one', async () => {
    const stored = tokens('a', soon());
    const renewed = {
      accessToken: 'b',
      refreshToken: 'b-r',
      expiresAt: later(),
    };
    service.getIntegrationById.mockResolvedValue(saved(stored));
    signsIn.oauthRefresh.mockResolvedValue(renewed);

    await expect(manager.getApiKey('org-a', saved(stored))).resolves.toBe('b');
    expect(signsIn.oauthRefresh).toHaveBeenCalledWith('a-r');
    expect(service.updateApiKey).toHaveBeenCalledWith(
      'org-a',
      'saved-1',
      JSON.stringify(renewed)
    );
    expect(redis.del).toHaveBeenCalledWith('third-party:refresh:saved-1');
  });

  it('does not spend a refresh token that another request already used', async () => {
    // The lock is free, but the tokens were renewed since they were read
    service.getIntegrationById.mockResolvedValue(saved(tokens('b', later())));

    await expect(
      manager.getApiKey('org-a', saved(tokens('a', soon())))
    ).resolves.toBe('b');
    expect(signsIn.oauthRefresh).not.toHaveBeenCalled();
    expect(redis.del).toHaveBeenCalledWith('third-party:refresh:saved-1');
  });

  it('waits for the request that is renewing and uses what it saved', async () => {
    redis.set.mockResolvedValue(null);
    service.getIntegrationById
      .mockResolvedValueOnce(saved(tokens('a', soon())))
      .mockResolvedValue(saved(tokens('b', later())));

    await expect(
      manager.getApiKey('org-a', saved(tokens('a', soon())))
    ).resolves.toBe('b');
    expect(signsIn.oauthRefresh).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('frees the lock when the renewal is refused', async () => {
    const stored = tokens('a', soon());
    service.getIntegrationById.mockResolvedValue(saved(stored));
    signsIn.oauthRefresh.mockRejectedValue(new HttpException('expired', 400));

    await expect(
      manager.getApiKey('org-a', saved(stored))
    ).rejects.toBeInstanceOf(HttpException);
    expect(service.updateApiKey).not.toHaveBeenCalled();
    expect(redis.del).toHaveBeenCalledWith('third-party:refresh:saved-1');
  });

  it('removes a connection even when the third party cannot be told', async () => {
    service.getIntegrationById.mockResolvedValue(saved(tokens('a', later())));
    signsIn.oauthRevoke.mockRejectedValue(new Error('down'));
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    await manager.deleteIntegration('org-a', 'saved-1');
    expect(signsIn.oauthRevoke).toHaveBeenCalledWith('a-r');
    expect(service.deleteIntegration).toHaveBeenCalledWith('org-a', 'saved-1');
    log.mockRestore();
  });
});
