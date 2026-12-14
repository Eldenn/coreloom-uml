import { Controller, Get } from '@nestjs/common'

export function cents(amount: number): number {
  return Math.round(amount * 100)
}

// A package that declares no framework: no reader beyond the generic level.
@Controller('shared')
export class SharedController {
  @Get()
  index() {
    return cents(1)
  }
}
