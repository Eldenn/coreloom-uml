import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

export async function ordersOf(userId: number) {
  return prisma.order.findMany({ where: { userId }, include: { products: true } })
}
