import { Router } from 'express'
import Stripe from 'stripe'

const stripe = new Stripe(process.env.STRIPE_SECRET ?? '')

export const payments = Router()

payments.post('/', async (request, response) => {
  const intent = await stripe.paymentIntents.create({ amount: request.body.amount, currency: 'eur' })
  response.json({ id: intent.id })
})
