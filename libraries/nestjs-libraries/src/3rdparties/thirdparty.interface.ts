import { Injectable } from '@nestjs/common';

export abstract class ThirdPartyAbstract<T = any> {
  abstract checkConnection(
    apiKey: string
  ): Promise<false | { name: string; username: string; id: string }>;
  abstract sendData(apiKey: string, data: T): Promise<string>;
  // Optional: whether the organization may see and connect this third party
  isAvailable?(organizationId: string): Promise<boolean>;
  [key: string]: ((apiKey: string, data?: any) => Promise<any>) | undefined;
}
// What an OAuth third party stores instead of an API key
export interface ThirdPartyOAuthTokens {
  accessToken: string;
  refreshToken: string;
  // epoch milliseconds
  expiresAt: number;
}

// Implemented by a third party whose `auth` is 'oauth'
export interface ThirdPartyOAuth {
  oauthUrl(
    redirectUri: string,
    data: { state: string; codeChallenge: string }
  ): Promise<string>;
  oauthTokens(
    code: string,
    data: { redirectUri: string; codeVerifier: string }
  ): Promise<ThirdPartyOAuthTokens>;
  oauthRefresh(refreshToken: string): Promise<ThirdPartyOAuthTokens>;
  oauthRevoke(refreshToken: string): Promise<void>;
}

export interface ThirdPartyParams {
  identifier: string;
  title: string;
  description: string;
  position: 'media' | 'media-library' | 'webhook' | 'composer';
  // 'oauth': connected by signing in at the third party, not by an API key
  auth?: 'oauth';
  // Link prefixes the third party makes itself. Posts keep them as they are:
  // no UTM params, no lead capture params and no shortlinking.
  protectedLinks?: string[];
  fields: {
    name: string;
    description: string;
    type: string;
    placeholder: string;
    validation?: RegExp;
  }[];
}

export function ThirdParty(params: ThirdPartyParams) {
  return function (target: any) {
    // Apply @Injectable decorator to the target class
    Injectable()(target);

    // Retrieve existing metadata or initialize an empty array
    const existingMetadata =
      Reflect.getMetadata('third:party', ThirdPartyAbstract) || [];

    // Add the metadata information for this method
    existingMetadata.push({ target, ...params });

    // Define metadata on the class prototype (so it can be retrieved from the class)
    Reflect.defineMetadata('third:party', existingMetadata, ThirdPartyAbstract);
  };
}
