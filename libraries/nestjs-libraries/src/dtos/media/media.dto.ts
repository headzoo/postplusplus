import {
  IsDefined,
  IsString,
  IsUrl,
  Matches,
  ValidateIf,
  ValidateNested,
  Validate,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  ValidCaptionsExtension,
  ValidUrlExtension,
  ValidUrlPath,
} from '@gitroom/helpers/utils/valid.url.path';

export class CaptionsDto {
  @IsString()
  @IsDefined()
  @Validate(ValidUrlPath)
  @Validate(ValidCaptionsExtension)
  path: string;

  @IsString()
  @IsDefined()
  @Matches(/^[a-z]{2}$/, {
    message: 'Captions language must be a two-letter code, like "en"',
  })
  language: string;
}

export class MediaDto {
  @IsString()
  @IsDefined()
  id: string;

  @IsString()
  @IsDefined()
  @Validate(ValidUrlPath)
  @Validate(ValidUrlExtension)
  path: string;

  @ValidateIf((o) => o.alt)
  @IsString()
  alt?: string;

  @ValidateIf((o) => o.captions)
  @ValidateNested()
  @Type(() => CaptionsDto)
  captions?: CaptionsDto;

  @ValidateIf((o) => o.thumbnail)
  @IsUrl()
  thumbnail?: string;
}
