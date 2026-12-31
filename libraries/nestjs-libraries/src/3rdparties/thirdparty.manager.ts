import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import {
  ThirdPartyAbstract,
  ThirdPartyOAuth,
  ThirdPartyOAuthTokens,
  ThirdPartyParams,
} from '@gitroom/nestjs-libraries/3rdparties/thirdparty.interface';
import { ModuleRef } from '@nestjs/core';
import { ThirdPartyService } from '@gitroom/nestjs-libraries/database/prisma/third-party/third-party.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { timer } from '@gitroom/helpers/utils/timer';

// A token is renewed a minute early, so it does not run out mid-call
const REFRESH_EARLY_MS = 60 * 1000;

// What the browser may not call through /third-party/function
const isReservedFunction = (name: string) =>
  ['checkConnection', 'sendData', 'isAvailable', 'constructor'].includes(
    name
  ) || name.startsWith('oauth');

@Injectable()
export class ThirdPartyManager {
  constructor(
    private _moduleRef: ModuleRef,
    private _thirdPartyService: ThirdPartyService
  ) {}

  async getAllThirdParties(org: string): Promise<any[]> {
    const list = Reflect.getMetadata('third:party', ThirdPartyAbstract) || [];
    const available = await Promise.all(
      list.map((p: any) => this.isAvailable(p.identifier, org))
    );

    return list
      .filter((_: any, index: number) => available[index])
      .map((p: any) => ({
        identifier: p.identifier,
        title: p.title,
        description: p.description,
        auth: p.auth,
        fields: p.fields || [],
      }));
  }

  getThirdPartyByName(
    identifier: string
  ): (ThirdPartyParams & { instance: ThirdPartyAbstract }) | undefined {
    const thirdParty = (
      Reflect.getMetadata('third:party', ThirdPartyAbstract) || []
    ).find((p: any) => p.identifier === identifier);

    if (!thirdParty) {
      return undefined;
    }

    return { ...thirdParty, instance: this._moduleRef.get(thirdParty.target) };
  }

  // A third party can hide itself from an organization (see `isAvailable`)
  async isAvailable(identifier: string, org: string): Promise<boolean> {
    const thirdParty = this.getThirdPartyByName(identifier);
    if (!thirdParty) {
      return false;
    }

    return (await thirdParty.instance.isAvailable?.(org)) ?? true;
  }

  canCall(identifier: string, functionName: string) {
    const thirdParty = this.getThirdPartyByName(identifier);
    return (
      !isReservedFunction(functionName) &&
      typeof thirdParty?.instance?.[functionName] === 'function'
    );
  }

  oauthRedirectUri(identifier: string) {
    return `${process.env.FRONTEND_URL}/integrations/third-party/${identifier}`;
  }

  // The sign in address at the third party, and what to keep until it
  // sends the user back
  async startOAuth(identifier: string) {
    const thirdParty = this.getOAuthThirdParty(identifier);
    const state = randomBytes(24).toString('base64url');
    const codeVerifier = randomBytes(48).toString('base64url');
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    const url = await thirdParty.instance.oauthUrl(
      this.oauthRedirectUri(identifier),
      { state, codeChallenge }
    );

    return { url, state, codeVerifier };
  }

  async completeOAuth(
    org: string,
    identifier: string,
    data: { code: string; codeVerifier: string }
  ) {
    const thirdParty = this.getOAuthThirdParty(identifier);
    const tokens = await thirdParty.instance.oauthTokens(data.code, {
      redirectUri: this.oauthRedirectUri(identifier),
      codeVerifier: data.codeVerifier,
    });

    const connect = await thirdParty.instance.checkConnection(
      tokens.accessToken
    );
    if (!connect) {
      throw new HttpException('Could not sign in', HttpStatus.BAD_REQUEST);
    }

    const save = await this.saveIntegration(
      org,
      identifier,
      JSON.stringify(tokens),
      connect
    );

    return { id: save.id };
  }

  // What to hand a third party function: the API key, or for an OAuth third
  // party an access token that still works
  async getApiKey(
    org: string,
    thirdParty: { id: string; identifier: string; apiKey: string }
  ): Promise<string> {
    // Also when it was connected before the third party hid itself
    if (!(await this.isAvailable(thirdParty.identifier, org))) {
      throw new HttpException('Invalid identifier', HttpStatus.BAD_REQUEST);
    }

    const stored = AuthService.fixedDecryption(thirdParty.apiKey);
    if (this.getThirdPartyByName(thirdParty.identifier)?.auth !== 'oauth') {
      return stored;
    }

    const tokens: ThirdPartyOAuthTokens = JSON.parse(stored);
    if (tokens.expiresAt - REFRESH_EARLY_MS > Date.now()) {
      return tokens.accessToken;
    }

    return this.refreshOAuth(org, thirdParty, tokens);
  }

  // A refresh token works once, so only one request renews at a time and the
  // others wait for what it saved
  private async refreshOAuth(
    org: string,
    thirdParty: { id: string; identifier: string },
    tokens: ThirdPartyOAuthTokens
  ): Promise<string> {
    const lock = `third-party:refresh:${thirdParty.id}`;
    if (!(await ioRedis.set(lock, '1', 'EX', 30, 'NX'))) {
      for (let attempt = 0; attempt < 20; attempt++) {
        await timer(250);
        const saved = await this.savedOAuthTokens(org, thirdParty.id);
        if (saved && saved.expiresAt > tokens.expiresAt) {
          return saved.accessToken;
        }
      }

      throw new HttpException('Try again in a moment', HttpStatus.CONFLICT);
    }

    try {
      // Another request may have renewed between this one reading the tokens
      // and taking the lock
      const saved = await this.savedOAuthTokens(org, thirdParty.id);
      if (saved && saved.expiresAt > tokens.expiresAt) {
        return saved.accessToken;
      }

      const renewed = await this.getOAuthThirdParty(
        thirdParty.identifier
      ).instance.oauthRefresh(tokens.refreshToken);
      await this._thirdPartyService.updateApiKey(
        org,
        thirdParty.id,
        JSON.stringify(renewed)
      );

      return renewed.accessToken;
    } finally {
      await ioRedis.del(lock);
    }
  }

  private async savedOAuthTokens(
    org: string,
    id: string
  ): Promise<ThirdPartyOAuthTokens | undefined> {
    const saved = await this.getIntegrationById(org, id);
    return saved && JSON.parse(AuthService.fixedDecryption(saved.apiKey));
  }

  private getOAuthThirdParty(identifier: string) {
    const thirdParty = this.getThirdPartyByName(identifier);
    if (thirdParty?.auth !== 'oauth') {
      throw new HttpException('Invalid identifier', HttpStatus.BAD_REQUEST);
    }

    return thirdParty as ThirdPartyParams & {
      instance: ThirdPartyAbstract & ThirdPartyOAuth;
    };
  }

  async deleteIntegration(org: string, id: string) {
    const thirdParty = await this.getIntegrationById(org, id);
    if (
      thirdParty &&
      this.getThirdPartyByName(thirdParty.identifier)?.auth === 'oauth'
    ) {
      // Best effort: the integration is removed here either way
      try {
        const tokens: ThirdPartyOAuthTokens = JSON.parse(
          AuthService.fixedDecryption(thirdParty.apiKey)
        );
        await this.getOAuthThirdParty(
          thirdParty.identifier
        ).instance.oauthRevoke(tokens.refreshToken);
      } catch (err) {
        console.log(err);
      }
    }

    return this._thirdPartyService.deleteIntegration(org, id);
  }

  getIntegrationById(org: string, id: string) {
    return this._thirdPartyService.getIntegrationById(org, id);
  }

  getAllThirdPartiesByOrganization(org: string) {
    return this._thirdPartyService.getAllThirdPartiesByOrganization(org);
  }

  saveIntegration(
    org: string,
    identifier: string,
    apiKey: string,
    data: { name: string; username: string; id: string }
  ) {
    return this._thirdPartyService.saveIntegration(
      org,
      identifier,
      apiKey,
      data
    );
  }
}
