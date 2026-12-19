import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

export async function signUp(email: string, name?: string) {
  return prisma.user.create({ data: { email, name } })
}

export async function userCount() {
  return prisma.user.count()
}

/** An order and its products, written in one transaction. */
export async function placeOrder(userId: number, total: string) {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } })
    return tx.order.create({ data: { userId: user.id, total } })
  })
}

/** A model the schema does not declare, and a client method that is no model: no edge. */
export async function decoys(client: { invoice: { create(): Promise<void> } }) {
  await prisma.invoice.findMany()
  await prisma.$queryRaw`SELECT 1`
  await client.invoice.create()
}
