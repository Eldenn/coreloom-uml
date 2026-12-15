import { Controller, Get } from '@nestjs/common'

// A NestJS decorator in an AdonisJS app: the NestJS reader does not run here.
@Controller('decoy')
export default class ReportsController {
  @Get()
  async index() {
    return []
  }
}
