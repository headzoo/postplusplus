jest.mock('@gitroom/nestjs-libraries/3rdparties/thirdparty.manager', () => ({
  ThirdPartyManager: class ThirdPartyManager {},
}));

jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/media/media.service',
  () => ({
    MediaService: class MediaService {},
  })
);

jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}) },
}));

const redis = {
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn(),
};
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {
    get: (...args: unknown[]) => redis.get(...args),
    set: (...args: unknown[]) => redis.set(...args),
    del: (...args: unknown[]) => redis.del(...args),
  },
}));

import { HttpException } from '@nestjs/common';
import { ThirdPartyController } from './third-party.controller';

describe('ThirdPartyController', () => {
  const manager = {
    isAvailable: jest.fn(),
    startOAuth: jest.fn(),
    completeOAuth: jest.fn(),
    getThirdPartyByName: jest.fn(),
    getIntegrationById: jest.fn(),
    getApiKey: jest.fn(),
    canCall: jest.fn(),
    saveIntegration: jest.fn(),
  };
  const controller = new ThirdPartyController(manager as any, {} as any);
  const org = { id: 'org-a' } as any;
  const stored = (data: object) =>
    JSON.stringify({
      codeVerifier: 'verifier',
      identifier: 'splatlabs',
      organizationId: 'org-a',
      ...data,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    manager.isAvailable.mockResolvedValue(true);
  });

  it('does not start a sign in for an organization that cannot use the third party', async () => {
    manager.isAvailable.mockResolvedValue(false);

    await expect(
      controller.getOAuthUrl(org, 'splatlabs')
    ).rejects.toBeInstanceOf(HttpException);
    expect(manager.isAvailable).toHaveBeenCalledWith('splatlabs', 'org-a');
    expect(manager.startOAuth).not.toHaveBeenCalled();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('keeps the sign in under its state, tied to the organization', async () => {
    manager.startOAuth.mockResolvedValue({
      url: 'https://admin.example/authorize',
      state: 'state-1',
      codeVerifier: 'verifier',
    });

    await expect(controller.getOAuthUrl(org, 'splatlabs')).resolves.toEqual({
      url: 'https://admin.example/authorize',
    });
    expect(redis.set).toHaveBeenCalledWith(
      'third-party-oauth:state-1',
      stored({}),
      'EX',
      600
    );
  });

  it('refuses a sign in that has expired', async () => {
    redis.get.mockResolvedValue(null);

    await expect(
      controller.connectOAuth(org, 'splatlabs', { state: 's', code: 'c' })
    ).rejects.toBeInstanceOf(HttpException);
    expect(manager.completeOAuth).not.toHaveBeenCalled();
  });

  it('refuses a sign in started by another organization', async () => {
    redis.get.mockResolvedValue(stored({ organizationId: 'org-b' }));

    await expect(
      controller.connectOAuth(org, 'splatlabs', { state: 's', code: 'c' })
    ).rejects.toBeInstanceOf(HttpException);
    expect(manager.completeOAuth).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('refuses a sign in started for another third party', async () => {
    redis.get.mockResolvedValue(stored({ identifier: 'other' }));

    await expect(
      controller.connectOAuth(org, 'splatlabs', { state: 's', code: 'c' })
    ).rejects.toBeInstanceOf(HttpException);
    expect(manager.completeOAuth).not.toHaveBeenCalled();
  });

  it('finishes a sign in once', async () => {
    redis.get.mockResolvedValue(stored({}));
    manager.completeOAuth.mockResolvedValue({ id: 'saved-1' });

    await expect(
      controller.connectOAuth(org, 'splatlabs', { state: 's', code: 'c' })
    ).resolves.toEqual({ id: 'saved-1' });
    expect(manager.completeOAuth).toHaveBeenCalledWith('org-a', 'splatlabs', {
      code: 'c',
      codeVerifier: 'verifier',
    });
    expect(redis.del).toHaveBeenCalledWith('third-party-oauth:s');
  });

  it('does not take an API key for a third party that signs in', async () => {
    manager.getThirdPartyByName.mockReturnValue({
      auth: 'oauth',
      instance: { checkConnection: jest.fn() },
    });

    await expect(
      controller.addApiKey(org, 'splatlabs', 'key')
    ).rejects.toBeInstanceOf(HttpException);
    expect(manager.saveIntegration).not.toHaveBeenCalled();
  });

  it('does not call a function the third party keeps to itself', async () => {
    const oauthRefresh = jest.fn();
    manager.getIntegrationById.mockResolvedValue({
      id: 'saved-1',
      identifier: 'splatlabs',
    });
    manager.getThirdPartyByName.mockReturnValue({
      instance: { oauthRefresh },
    });
    manager.canCall.mockReturnValue(false);

    await expect(
      controller.callFunction(org, 'saved-1', 'oauthRefresh', {})
    ).rejects.toBeInstanceOf(HttpException);
    expect(manager.canCall).toHaveBeenCalledWith('splatlabs', 'oauthRefresh');
    expect(oauthRefresh).not.toHaveBeenCalled();
    expect(manager.getApiKey).not.toHaveBeenCalled();
  });
});
