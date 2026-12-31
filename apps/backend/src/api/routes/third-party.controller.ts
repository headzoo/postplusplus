import {
  Body,
  Controller,
  Get,
  HttpException,
  Param,
  Post,
  Delete,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ThirdPartyManager } from '@gitroom/nestjs-libraries/3rdparties/thirdparty.manager';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { ImportMediaDto } from '@gitroom/nestjs-libraries/dtos/third-party/import-media.dto';
import { ThirdPartyOAuthConnectDto } from '@gitroom/nestjs-libraries/dtos/third-party/oauth-connect.dto';

@ApiTags('Third Party')
@Controller('/third-party')
export class ThirdPartyController {
  private storage = UploadFactory.createStorage();

  constructor(
    private _thirdPartyManager: ThirdPartyManager,
    private _mediaService: MediaService
  ) {}

  @Get('/list')
  async getThirdPartyList(@GetOrgFromRequest() organization: Organization) {
    return this._thirdPartyManager.getAllThirdParties(organization.id);
  }

  // For a third party that is connected by signing in (`auth: 'oauth'`)
  @Get('/:identifier/oauth/url')
  async getOAuthUrl(
    @GetOrgFromRequest() organization: Organization,
    @Param('identifier') identifier: string
  ) {
    if (
      !(await this._thirdPartyManager.isAvailable(identifier, organization.id))
    ) {
      throw new HttpException('Invalid identifier', 400);
    }

    const { url, state, codeVerifier } =
      await this._thirdPartyManager.startOAuth(identifier);

    await ioRedis.set(
      `third-party-oauth:${state}`,
      JSON.stringify({
        codeVerifier,
        identifier,
        organizationId: organization.id,
      }),
      'EX',
      600
    );

    return { url };
  }

  @Post('/:identifier/oauth/connect')
  async connectOAuth(
    @GetOrgFromRequest() organization: Organization,
    @Param('identifier') identifier: string,
    @Body() body: ThirdPartyOAuthConnectDto
  ) {
    const stored = await ioRedis.get(`third-party-oauth:${body.state}`);
    if (!stored) {
      throw new HttpException('Sign in expired, please try again', 400);
    }

    const saved = JSON.parse(stored);
    if (
      saved.organizationId !== organization.id ||
      saved.identifier !== identifier ||
      !(await this._thirdPartyManager.isAvailable(identifier, organization.id))
    ) {
      throw new HttpException('Invalid identifier', 400);
    }

    // The code works once, so the request can only be tried again while the
    // exchange has not succeeded.
    const result = await this._thirdPartyManager.completeOAuth(
      organization.id,
      identifier,
      { code: body.code, codeVerifier: saved.codeVerifier }
    );
    await ioRedis.del(`third-party-oauth:${body.state}`);
    return result;
  }

  @Get('/')
  async getSavedThirdParty(@GetOrgFromRequest() organization: Organization) {
    return Promise.all(
      (
        await this._thirdPartyManager.getAllThirdPartiesByOrganization(
          organization.id
        )
      ).map((thirdParty) => {
        const { description, fields, position, title } =
          this._thirdPartyManager.getThirdPartyByName(thirdParty.identifier);
        return {
          ...thirdParty,
          title,
          position,
          fields,
          description,
        };
      })
    );
  }

  @Delete('/:id')
  deleteById(
    @GetOrgFromRequest() organization: Organization,
    @Param('id') id: string
  ) {
    return this._thirdPartyManager.deleteIntegration(organization.id, id);
  }

  @Post('/:id/submit')
  async generate(
    @GetOrgFromRequest() organization: Organization,
    @Param('id') id: string,
    @Body() data: any
  ) {
    const thirdParty = await this._thirdPartyManager.getIntegrationById(
      organization.id,
      id
    );

    if (!thirdParty) {
      throw new HttpException('Integration not found', 404);
    }

    const thirdPartyInstance = this._thirdPartyManager.getThirdPartyByName(
      thirdParty.identifier
    );

    if (!thirdPartyInstance) {
      throw new HttpException('Invalid identifier', 400);
    }

    const loadedData = await thirdPartyInstance?.instance?.sendData(
      await this._thirdPartyManager.getApiKey(organization.id, thirdParty),
      data
    );

    const file = await this.storage.uploadSimple(loadedData);
    return this._mediaService.saveFile(
      organization.id,
      file.split('/').pop(),
      file
    );
  }

  @Post('/function/:id/:functionName')
  async callFunction(
    @GetOrgFromRequest() organization: Organization,
    @Param('id') id: string,
    @Param('functionName') functionName: string,
    @Body() data: any
  ) {
    const thirdParty = await this._thirdPartyManager.getIntegrationById(
      organization.id,
      id
    );

    if (!thirdParty) {
      throw new HttpException('Integration not found', 404);
    }

    const thirdPartyInstance = this._thirdPartyManager.getThirdPartyByName(
      thirdParty.identifier
    );

    if (!thirdPartyInstance) {
      throw new HttpException('Invalid identifier', 400);
    }

    if (!this._thirdPartyManager.canCall(thirdParty.identifier, functionName)) {
      throw new HttpException('Invalid function', 400);
    }

    return thirdPartyInstance?.instance?.[functionName](
      await this._thirdPartyManager.getApiKey(organization.id, thirdParty),
      data
    );
  }

  @Post('/:id/import')
  async importMedia(
    @GetOrgFromRequest() organization: Organization,
    @Param('id') id: string,
    @Body() body: ImportMediaDto
  ) {
    const thirdParty = await this._thirdPartyManager.getIntegrationById(
      organization.id,
      id
    );

    if (!thirdParty) {
      throw new HttpException('Integration not found', 404);
    }

    const thirdPartyInstance = this._thirdPartyManager.getThirdPartyByName(
      thirdParty.identifier
    );

    if (!thirdPartyInstance) {
      throw new HttpException('Invalid identifier', 400);
    }

    const downloadUrls = await thirdPartyInstance?.instance?.['importMedia']?.(
      await this._thirdPartyManager.getApiKey(organization.id, thirdParty),
      body.items
    );

    if (!downloadUrls || !Array.isArray(downloadUrls)) {
      throw new HttpException('Import not supported', 400);
    }

    const results = [];
    for (const item of downloadUrls) {
      const file = await this.storage.uploadSimple(item.url);
      const saved = await this._mediaService.saveFile(
        organization.id,
        item.name || file.split('/').pop(),
        file
      );
      results.push(saved);
    }

    return results;
  }

  @Post('/:identifier')
  async addApiKey(
    @GetOrgFromRequest() organization: Organization,
    @Param('identifier') identifier: string,
    @Body('api') api: string
  ) {
    const thirdParty = this._thirdPartyManager.getThirdPartyByName(identifier);
    if (
      !thirdParty ||
      thirdParty.auth === 'oauth' ||
      !(await this._thirdPartyManager.isAvailable(identifier, organization.id))
    ) {
      throw new HttpException('Invalid identifier', 400);
    }

    const connect = await thirdParty.instance.checkConnection(api);
    if (!connect) {
      throw new HttpException('Invalid API key', 400);
    }

    try {
      const save = await this._thirdPartyManager.saveIntegration(
        organization.id,
        identifier,
        api,
        {
          name: connect.name,
          username: connect.username,
          id: connect.id,
        }
      );

      return {
        id: save.id,
      };
    } catch (e) {
      console.log(e);
      throw new HttpException('Integration Already Exists', 400);
    }
  }
}
