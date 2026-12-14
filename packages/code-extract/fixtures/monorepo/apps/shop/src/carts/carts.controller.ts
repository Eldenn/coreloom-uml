import { Controller, Get, Post } from '@nestjs/common'

@Controller('carts')
export class CartsController {
  @Get(':id')
  show() {
    return {}
  }

  @Post()
  create() {
    return {}
  }
}
