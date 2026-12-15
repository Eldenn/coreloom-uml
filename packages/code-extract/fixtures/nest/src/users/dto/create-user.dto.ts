import { IsEmail, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator'
import { Role } from '../role.enum'

export class CreateUserDto {
  @IsEmail()
  email: string

  @IsOptional()
  @IsString()
  @MaxLength(80)
  displayName?: string

  @IsEnum(Role)
  role: Role
}
