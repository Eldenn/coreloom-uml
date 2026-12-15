import router from '@adonisjs/core/services/router'

// An AdonisJS route in a NestJS app: the AdonisJS reader does not run here.
router.get('/decoy', () => 'no')
