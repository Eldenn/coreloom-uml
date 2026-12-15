import { CreateCartDto } from '@monorepo/dto'
import { Body, Controller, Get, Post } from '@nestjs/common'

@Controller('carts')
export class CartsController {
  @Get(':id')
  show() {
    return {}
  }

  @Post()
  create(@Body() input: CreateCartDto) {
    return input
  }
}
