import { IsInt, IsString, Min } from 'class-validator'

/** Shared by the shop and its clients: a library that declares class-validator only. */
export class CreateCartDto {
  @IsString()
  productId: string

  @IsInt()
  @Min(1)
  quantity: number
}
