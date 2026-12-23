const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;
const BUSINESS_TIME_ZONE = 'America/Argentina/Buenos_Aires';
const ACCESS_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isValidAccessExpiryDate = (value) => {
    if (typeof value !== 'string' || !ACCESS_DATE_PATTERN.test(value)) {
        return false;
    }

    const parsedDate = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === value;
};

const getBusinessDateKey = (date = new Date()) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: BUSINESS_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);
    const dateParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
};

const getAccessDaysRemaining = (accessExpiresOn, now = new Date()) => {
    if (accessExpiresOn === null || accessExpiresOn === undefined || accessExpiresOn === '') {
        return null;
    }
    if (!isValidAccessExpiryDate(accessExpiresOn)) {
        throw new Error('La fecha de vencimiento del acceso almacenada no es válida.');
    }

    const expiryDay = Date.parse(`${accessExpiresOn}T00:00:00.000Z`);
    const currentDay = Date.parse(`${getBusinessDateKey(now)}T00:00:00.000Z`);
    return Math.round((expiryDay - currentDay) / DAY_IN_MILLISECONDS);
};

module.exports = {
    isValidAccessExpiryDate,
    getAccessDaysRemaining
};
