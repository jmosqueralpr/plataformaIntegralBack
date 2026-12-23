const PAGE_ACCESS_KEYS = [
    'dashboard',
    'taskManager',
    'expirationTracker',
    'searchSolutions',
    'aisLive',
    'verificadorMGE8',
    'gpsConverter',
    'dashboardBaseAIS',
    'dashEnlaces',
    'gestionar',
    'comprasDYB',
    'comprasVNA',
    'comprasEmepa',
    'comprasHidrovia',
    'dropboxBackup',
    'gestorDeContraseñas',
    'telegramMessages',
    'asistenteTelegram'
];

const PAGE_ACCESS_PROFILES = {
    operational: ['dashboard', 'taskManager', 'expirationTracker', 'searchSolutions', 'dashEnlaces'],
    full: PAGE_ACCESS_KEYS
};

module.exports = {
    PAGE_ACCESS_KEYS,
    PAGE_ACCESS_PROFILES
};
