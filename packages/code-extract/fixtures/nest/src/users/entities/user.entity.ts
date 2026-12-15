import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm'
import { Article } from '../../articles/entities/article.entity'
import { Role } from '../role.enum'

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string

  @Column({ length: 254, unique: true })
  email: string

  @Column({ name: 'display_name', type: 'varchar', length: 80, nullable: true })
  displayName: string | null

  @Column({ type: 'enum', enum: Role, default: Role.Reader })
  role: Role

  @OneToMany(() => Article, (article) => article.author)
  articles: Article[]

  @CreateDateColumn()
  createdAt: Date

  @UpdateDateColumn()
  updatedAt: Date
}
