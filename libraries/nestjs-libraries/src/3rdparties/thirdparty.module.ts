import { Global, Module } from '@nestjs/common';
import { HeygenProvider } from '@gitroom/nestjs-libraries/3rdparties/heygen/heygen.provider';
import { ReelFarmProvider } from '@gitroom/nestjs-libraries/3rdparties/reelfarm/reelfarm.provider';
import { SplatLabsProvider } from '@gitroom/nestjs-libraries/3rdparties/splatlabs/splatlabs.provider';
import { ThirdPartyAbstract } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.interface';
import { ThirdPartyManager } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.manager';

@Global()
@Module({
  providers: [
    HeygenProvider,
    ReelFarmProvider,
    SplatLabsProvider,
    ThirdPartyManager,
  ],
  get exports() {
    return this.providers;
  },
})
export class ThirdPartyModule {}

// Link prefixes the third parties make themselves (see `protectedLinks`).
// It lives next to the providers list so they are all registered wherever
// this is read, also in an app that does not load the module.
export const thirdPartyProtectedLinks = (): string[] =>
  (Reflect.getMetadata('third:party', ThirdPartyAbstract) || []).flatMap(
    (p: { protectedLinks?: string[] }) => p.protectedLinks || []
  );
