import { BullModule } from '@nestjs/bull'
import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import { ArticlesModule } from './articles/articles.module'
import { AuthModule } from './auth/auth.module'
import { ThrottleGuard } from './common/throttle.guard'
import { HealthController } from './health/health.controller'
import { MailModule } from './mail/mail.module'
import { UsersModule } from './users/users.module'

@Module({
  imports: [
    TypeOrmModule.forRoot({ type: 'postgres', autoLoadEntities: true }),
    BullModule.forRoot({ redis: { host: 'localhost', port: 6379 } }),
    UsersModule,
    ArticlesModule,
    AuthModule,
    MailModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottleGuard }],
})
export class AppModule {}
