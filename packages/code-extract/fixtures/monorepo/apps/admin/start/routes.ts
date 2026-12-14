import router from '@adonisjs/core/services/router'

const ReportsController = () => import('#app/reports/controllers/reports-controller')

router.get('/reports', [ReportsController, 'index'])
