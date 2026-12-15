import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common'
import { Role } from '../users/role.enum'

@Injectable()
export class RolesGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest()
    return request.user?.role === Role.Admin
  }
}
