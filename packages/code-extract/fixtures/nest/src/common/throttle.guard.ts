import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common'

/** Lets every request through: stands for a rate limiter in this sample. */
@Injectable()
export class ThrottleGuard implements CanActivate {
  canActivate(_context: ExecutionContext): boolean {
    return true
  }
}
