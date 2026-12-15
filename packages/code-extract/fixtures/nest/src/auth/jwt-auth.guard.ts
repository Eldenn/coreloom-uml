import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'

@Injectable()
export class JwtAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest()
    const header: string | undefined = request.headers.authorization
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException()
    request.user = { id: header.slice('Bearer '.length) }
    return true
  }
}
