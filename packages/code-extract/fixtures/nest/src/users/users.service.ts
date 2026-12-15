import { InjectQueue } from '@nestjs/bull'
import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Queue } from 'bull'
import type { Repository } from 'typeorm'
import type { CreateUserDto } from './dto/create-user.dto'
import type { UpdateUserDto } from './dto/update-user.dto'
import { User } from './entities/user.entity'

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectQueue('mail') private readonly mailQueue: Queue,
  ) {}

  findAll() {
    return this.users.find()
  }

  async findOne(id: string) {
    const user = await this.users.findOneBy({ id })
    if (!user) throw new NotFoundException()
    return user
  }

  async create(input: CreateUserDto) {
    const user = await this.users.save(this.users.create(input))
    await this.mailQueue.add('welcome', { userId: user.id })
    return user
  }

  async update(id: string, input: UpdateUserDto) {
    await this.users.update({ id }, input)
    return this.findOne(id)
  }

  async remove(id: string) {
    await this.users.delete({ id })
  }
}
