import express from 'express'
import { payments } from './routes/payments'

export const app = express()
app.use(express.json())
app.use('/payments', payments)
app.listen(3000)
