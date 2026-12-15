import { Process, Processor } from '@nestjs/bull'
import type { Job } from 'bull'

@Processor('mail')
export class MailProcessor {
  @Process('welcome')
  async sendWelcome(job: Job<{ userId: string }>) {
    return { sent: job.data.userId }
  }
}
