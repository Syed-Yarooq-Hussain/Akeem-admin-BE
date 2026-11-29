import { Type, Transform } from 'class-transformer';
import {
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  Matches,
} from 'class-validator';
import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
export const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
export class PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() websiteId?: string;
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ApiPropertyOptional({ default: 20 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(100) search?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(30) status?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsUUID() jobId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() from?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsDateString() to?: string;
}
export class ContactDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @ApiProperty() @Transform(normalizeEmail) @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) subject!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(10000) message!: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  captchaToken?: string;
}
export class ApplicationDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) applicantName!: string;
  @ApiProperty() @Transform(normalizeEmail) @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  coverLetter?: string;
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  captchaToken?: string;
}
export class WebsiteDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @ApiProperty() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(100) slug!: string;
  @ApiProperty()
  @Matches(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
  domain!: string;
  @ApiProperty() @Transform(normalizeEmail) @IsEmail() @MaxLength(254) contactEmail!: string;
  @ApiProperty({ enum: ['active', 'inactive'] }) @IsIn(['active', 'inactive']) status!: string;
}
export class JobDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @ApiProperty() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(100) slug!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(120) department?: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(200) location!: string;
  @ApiProperty({ enum: ['FullTime', 'PartTime', 'Contract', 'Temporary', 'Internship'] })
  @IsIn(['FullTime', 'PartTime', 'Contract', 'Temporary', 'Internship'])
  employmentType!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(50000) description!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(30000) requirements!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(120) salaryRange?: string;
  @ApiProperty({ required: false, type: String, format: 'date-time', nullable: true })
  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;
}
export class ContactStatusDto {
  @ApiProperty({ enum: ['New', 'Read', 'Resolved', 'Spam'] })
  @IsIn(['New', 'Read', 'Resolved', 'Spam'])
  status!: string;
}
export class ApplicationStatusDto {
  @ApiProperty({ enum: ['New', 'Reviewing', 'Shortlisted', 'Rejected', 'Hired'] })
  @IsIn(['New', 'Reviewing', 'Shortlisted', 'Rejected', 'Hired'])
  status!: string;
}
export class JobStatusDto {
  @ApiProperty({ enum: ['Draft', 'Published', 'Closed'] })
  @IsIn(['Draft', 'Published', 'Closed'])
  status!: string;
}
