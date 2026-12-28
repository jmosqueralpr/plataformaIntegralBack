const TelegramBot = require('node-telegram-bot-api');
const crypto = require('crypto');
const fs = require('fs/promises');
require('dotenv').config(); // Cargar el archivo .env

const User = require('../../models/user.model');
const Expiration = require('../../models/expiration.model');
const Solution = require('../../models/solution.model');
const Task = require('../../models/task.model');
const TelegramSession = require('../../models/telegramSession.model');
const Base = require('../../models/base.model');
const BaseAnual = require('../../models/baseAnual.model');
const BaseEvento = require('../../models/baseEvento.model');
const { getStoredPhotoPath } = require('../basePhotoStorage');
const { getBaseDataFilePath } = require('../baseDataStorage');
const { formatCampaignYearLabel, getCurrentCampaignStartYear } = require('../../utils/campaignPeriod');

const { getStatus } = require('../../utils/tcpMonitor');

/* HANDLERS */

/* Token Handler */

const ENV = process.env.NODE_ENV || 'development';
const PLATFORM_URL = 'http://190.210.40.127:55000';

const token = /* Token para produccion y token para desarrollo, para que no haya conflicto entre los dos */
  ENV === 'production'
    ? process.env.BOT_TOKEN_PROD
    : process.env.BOT_TOKEN_DEV;

if (!token) {
  throw new Error(`Missing Telegram bot token for ${ENV} environment.`);
}

const bot = new TelegramBot(token, { polling: true });

bot.setMyCommands([
  { command: 'start', description: 'Abrir el menú principal' },
  { command: 'help', description: 'Ver la ayuda del bot' },
  { command: 'cancel', description: 'Cancelar la acción actual' },
  { command: 'perfil', description: 'Ver mi perfil' },
  { command: 'vincular', description: 'Vincular mi cuenta' }
]).catch((error) => {
  console.error('No se pudo registrar el menú de comandos de Telegram:', error.message);
});

bot.on('polling_error', (error) => {
  console.error('Telegram polling error:', error.message);
});

/* JOBS */
const initializeExpirationReminder = require('./jobs/expirationsReminder.jobs');
initializeExpirationReminder(bot);

/* SESIONES MANUALES */
const pendingExpirations = new Map();
const pendingTaskDrafts = new Map();
const pendingLinkCodes = new Map();
const userSessions = new Map();
const chatStateQueues = new Map();

function withPersistentChatState(chatId, handler) {
  const key = String(chatId);
  const previous = chatStateQueues.get(key) || Promise.resolve();
  const current = previous
    .catch(() => undefined)
    .then(() => processPersistentChatState(chatId, handler));
  chatStateQueues.set(key, current);
  return current.finally(() => {
    if (chatStateQueues.get(key) === current) chatStateQueues.delete(key);
  });
}

async function processPersistentChatState(chatId, handler) {
  const key = String(chatId);
  try {
    const savedState = await TelegramSession.findOne({
      chatId: key,
      expiresAt: { $gt: new Date() }
    }).lean();

    pendingExpirations.delete(chatId);
    pendingTaskDrafts.delete(chatId);
    pendingLinkCodes.delete(chatId);
    userSessions.delete(chatId);
    if (savedState?.pendingExpirations) pendingExpirations.set(chatId, savedState.pendingExpirations);
    if (savedState?.pendingTaskDrafts) pendingTaskDrafts.set(chatId, savedState.pendingTaskDrafts);
    if (savedState?.pendingLinkCode) pendingLinkCodes.set(chatId, true);
    if (savedState?.userSession) userSessions.set(chatId, savedState.userSession);

    const result = await handler();
    const state = {
      pendingExpirations: pendingExpirations.get(chatId) || null,
      pendingTaskDrafts: pendingTaskDrafts.get(chatId) || null,
      pendingLinkCode: pendingLinkCodes.get(chatId) === true,
      userSession: userSessions.get(chatId) || null
    };
    const hasPendingState = Boolean(
      state.pendingExpirations ||
      state.pendingTaskDrafts ||
      state.pendingLinkCode ||
      (state.userSession && Object.keys(state.userSession).length)
    );

    if (!hasPendingState) {
      await TelegramSession.deleteOne({ chatId: key });
    } else {
      await TelegramSession.findOneAndUpdate(
        { chatId: key },
        {
          $set: {
            ...state,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }

    return result;
  } catch (error) {
    console.error('Error en el flujo de Telegram:', error);
    try {
      await bot.sendMessage(chatId, '⚠️ No se pudo completar esa acción. Intentá nuevamente.');
    } catch (sendError) {
      console.error('No se pudo informar el error al chat de Telegram:', sendError.message);
    }
  }
}

function parseLocalDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  date.setHours(0, 0, 0, 0);
  return date;
}

function isTodayOrFuture(value) {
  const date = parseLocalDate(value);
  if (!date) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return date >= today;
}

function isValidTime(value) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function resolveAssignedUsers(value, currentUsername) {
  if (value.trim() === '-') return [currentUsername];

  const usernames = [...new Set(value.split(',').map((username) => username.trim()).filter(Boolean))];
  if (!usernames.length) return null;

  const users = await User.find({ username: { $in: usernames } }).select('username').lean();
  if (users.length !== usernames.length) return null;
  return usernames;
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* MENÚ PRINCIPAL */
const TELEGRAM_MENUS = {
  main: [
    [{ text: '🌐 Enlace a la plataforma', url: PLATFORM_URL }],
    [{ text: '🔎 Buscar soluciones', callback_data: 'buscar_solución' }],
    [{ text: '📋 Tareas', callback_data: 'menu_tareas' }],
    [{ text: '📅 Vencimientos', callback_data: 'menu_vencimientos' }],
    [{ text: '🧊 Bases Antárticas', callback_data: 'menu_bases' }],
    [{ text: '👤 Mi perfil', callback_data: 'ver_perfil' }]
  ],
  tasks: [
    [{ text: '📋 Ver mis tareas', callback_data: 'ver_tareas' }],
    [{ text: '➕ Crear nueva tarea', callback_data: 'crear_tarea' }],
    [{ text: '↩️ Menú principal', callback_data: 'mostrar_menu' }]
  ],
  expirations: [
    [{ text: '📋 Ver vencimientos', callback_data: 'ver_vencimientos' }],
    [{ text: '➕ Agendar vencimiento', callback_data: 'crear_vencimiento' }],
    [{ text: '🔔 Mis alertas', callback_data: '/mis_alertas' }],
    [{ text: '↩️ Menú principal', callback_data: 'mostrar_menu' }]
  ],
  bases: [
    [{ text: '🔎 Consultar una base', callback_data: 'bases_consultar' }],
    [{ text: '📊 Resumen general', callback_data: 'bases_resumen' }],
    [{ text: '↩️ Menú principal', callback_data: 'mostrar_menu' }]
  ]
};

const TELEGRAM_MENU_TITLES = {
  tasks: '📋 Tareas',
  expirations: '📅 Vencimientos',
  bases: '🧊 Bases Antárticas'
};

function mostrarMenu(chatId, customText = '¡Hola! ¿Qué te gustaría hacer?', messageId) {
  const options = { reply_markup: { inline_keyboard: TELEGRAM_MENUS.main } };
  if (messageId) {
    return bot.editMessageText(customText, { chat_id: chatId, message_id: messageId, ...options });
  }
  return bot.sendMessage(chatId, customText, options);
}

function mostrarSubmenu(chatId, messageId, menuName) {
  const menu = TELEGRAM_MENUS[menuName];
  return bot.editMessageText(TELEGRAM_MENU_TITLES[menuName], {
    chat_id: chatId,
    message_id: messageId,
    reply_markup: { inline_keyboard: menu }
  });
}

function sendCancelablePrompt(chatId, text, options = {}) {
  const { reply_markup: replyMarkup = {}, ...messageOptions } = options;
  const inlineKeyboard = Array.isArray(replyMarkup.inline_keyboard)
    ? replyMarkup.inline_keyboard
    : [];
  return bot.sendMessage(chatId, text, {
    ...messageOptions,
    reply_markup: {
      ...replyMarkup,
      inline_keyboard: [
        ...inlineKeyboard,
        [{ text: '✖️ Cancelar', callback_data: 'cancel_flow' }]
      ]
    }
  });
}

function escapeTelegramValue(value, maxLength = 400) {
  const text = value === undefined || value === null ? '' : String(value).trim();
  if (!text) return 'Sin información';
  const escapedText = escapeHtml(text);
  if (escapedText.length <= maxLength) return escapedText;

  let endIndex = maxLength - 3;
  const lastAmpersand = escapedText.lastIndexOf('&', endIndex);
  const lastSemicolon = escapedText.lastIndexOf(';', endIndex);
  if (lastAmpersand > lastSemicolon) endIndex = lastAmpersand;
  return `${escapedText.slice(0, endIndex)}...`;
}

function formatOptionalTelegramField(label, value, maxLength = 400) {
  if (value === undefined || value === null || !String(value).trim()) return null;
  return `<b>${label}:</b> ${escapeTelegramValue(value, maxLength)}`;
}

function chunkInlineButtons(buttons, rowSize = 2) {
  const rows = [];
  for (let index = 0; index < buttons.length; index += rowSize) {
    rows.push(buttons.slice(index, index + rowSize));
  }
  return rows;
}

function editTelegramMessage(chatId, messageId, text, inlineKeyboard) {
  return bot.editMessageText(text, {
    chat_id: chatId,
    message_id: messageId,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: inlineKeyboard }
  }).catch((error) => {
    const description = error && error.response && error.response.body
      ? error.response.body.description
      : '';
    if (
      description === 'Bad Request: message is not modified'
      || (error.message && error.message.includes('message is not modified'))
    ) {
      return;
    }
    throw error;
  });
}

function unresolvedEventsFilter(baseId) {
  return {
    base_id: baseId,
    fecha_resolucion: null
  };
}

function formatTelegramDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Fecha desconocida' : date.toISOString().slice(0, 10);
}

function formatBaseUpdatedDate(base) {
  const value = base.informacion_general_actualizada_en || base.updatedAt || base.createdAt;
  if (!value) return '-';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';

  return date.toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'America/Argentina/Buenos_Aires'
  });
}

function getCampaignStatus(campaign) {
  const statusLabels = {
    planificada: '🗓️ Planificada',
    enviada: '📦 Enviada',
    recibida: '✅ Recibida',
    cerrada: '🏁 Cerrada'
  };
  return statusLabels[campaign.estado_campania]
    || (campaign.enviado ? '📦 Enviada' : '⏳ Pendiente de envío');
}

function formatTelegramCampaignLabel(year, includeCurrentMarker = false) {
  const isCurrentCampaign = Number(year) === getCurrentCampaignStartYear();
  const label = formatCampaignYearLabel(year);
  return includeCurrentMarker && isCurrentCampaign ? `${label} · ⭐ Actual` : label;
}

function buildBaseDetailsKeyboard(baseId, campaigns, photoCount = 0) {
  const yearButtons = campaigns
    .map((campaign) => Number(campaign.anio))
    .filter(Number.isInteger)
    .map((year) => ({
      text: formatTelegramCampaignLabel(year, true),
      callback_data: `bases_campania_${baseId}_${year}`
    }));

  const keyboard = chunkInlineButtons(yearButtons, 3);
  keyboard.push([{
    text: photoCount ? `🖼️ Ver fotos (${photoCount})` : '🖼️ Fotos (sin cargar)',
    callback_data: `bases_fotos_${baseId}`
  }]);
  keyboard.push([{ text: '↩️ Elegir otra base', callback_data: 'bases_consultar' }]);
  keyboard.push([{ text: '📊 Resumen general', callback_data: 'bases_resumen' }]);
  keyboard.push([{ text: '↩️ Menú de bases', callback_data: 'menu_bases' }]);
  return keyboard;
}

function buildCampaignDetailsKeyboard(base, campaign, campaigns) {
  const keyboard = buildBaseDetailsKeyboard(
    base._id,
    campaigns,
    base.photos?.length || 0
  );
  const remitoCount = (campaign.remitos_entrega?.length || 0)
    + (campaign.remitos_recepcion?.length || 0);

  keyboard.unshift([{
    text: `📄 Remitos (${remitoCount})`,
    callback_data: `bases_remitos_${base._id}_${campaign.anio}`
  }]);

  return keyboard;
}

function canAccessBaseAIS(user) {
  const role = String(user.role || 'user').trim().toLowerCase().replace(/[_\s]+/g, '');
  if (role === 'superadmin') return true;
  if (user.isActive === false) return false;

  const pageAccess = typeof user.pageAccess?.get === 'function'
    ? user.pageAccess.get('dashboardBaseAIS')
    : user.pageAccess?.dashboardBaseAIS;

  return !pageAccess || pageAccess.access !== false;
}

function buildCampaignDetailsText(base, campaign) {
  const formatItems = (items, showPrepared = false) => {
    if (!Array.isArray(items) || items.length === 0) return null;
    const lines = items.slice(0, 8).map((item) => {
      const preparedText = showPrepared ? ` · ${item.preparado ? '✅ Preparado' : '⏳ Pendiente'}` : '';
      const quantity = String(item.cantidad || 1).slice(0, 20);
      return `• ${escapeTelegramValue(item.nombre, 100)} × ${quantity}${preparedText}`;
    });
    if (items.length > 8) lines.push(`… y ${items.length - 8} más`);
    return lines.join('\n');
  };

  const sections = [
    `🧊 <b>${escapeTelegramValue(base.nombre_base, 100)}</b>\n🗓️ <b>Campaña ${formatTelegramCampaignLabel(campaign.anio, true)}</b>`,
    `🚦 <b>Estado:</b> ${escapeTelegramValue(getCampaignStatus(campaign), 100)}`
  ];
  const needs = formatOptionalTelegramField('Necesidades', campaign.necesidades_campania);
  const materialsToSend = formatItems(campaign.a_enviar, true);
  const deliveredItems = formatItems(campaign.elementos_entregados);
  const completedTasks = formatOptionalTelegramField('Tareas ejecutadas', campaign.tareas_ejecutadas);
  const pendingTasks = formatOptionalTelegramField('Tareas pendientes', campaign.tareas_pendientes);

  if (needs) sections.push(`📌 ${needs}`);
  if (materialsToSend) sections.push(`📦 <b>Materiales a enviar</b>\n${materialsToSend}`);
  if (deliveredItems) sections.push(`✅ <b>Elementos recibidos</b>\n${deliveredItems}`);
  if (completedTasks) sections.push(`🛠️ ${completedTasks}`);
  if (pendingTasks) sections.push(`⏳ ${pendingTasks}`);
  if (sections.length === 2) sections.push('ℹ️ No hay más datos cargados para esta campaña.');
  return sections.join('\n\n');
}

async function mostrarBasesDisponibles(chatId, messageId) {
  const bases = await Base.find({})
    .select('nombre_base tipo_base')
    .sort({ nombre_base: 1 })
    .lean();

  if (!bases.length) {
    return editTelegramMessage(chatId, messageId, 'No hay bases registradas.', [
      [{ text: '↩️ Menú de bases', callback_data: 'menu_bases' }]
    ]);
  }

  const buttons = bases.map((base) => {
    const name = base.nombre_base || 'Base sin nombre';
    const label = name.length > 36 ? `${name.slice(0, 33)}...` : name;
    return {
      text: label,
      callback_data: `bases_base_${base._id}`
    };
  });

  const keyboard = chunkInlineButtons(buttons);
  keyboard.push([{ text: '📊 Resumen general', callback_data: 'bases_resumen' }]);
  keyboard.push([{ text: '↩️ Menú de bases', callback_data: 'menu_bases' }]);
  return editTelegramMessage(chatId, messageId, '🧊 <b>Elegí una base antártica:</b>', keyboard);
}

async function mostrarBase(chatId, messageId, baseId) {
  const base = await Base.findById(baseId).select('+photos').lean();
  if (!base) {
    return editTelegramMessage(chatId, messageId, 'No encontré esa base.', [
      [{ text: '↩️ Elegir otra base', callback_data: 'bases_consultar' }]
    ]);
  }

  const eventFilter = unresolvedEventsFilter(base._id);
  const [campaigns, openEventCount, openEvents] = await Promise.all([
    BaseAnual.find({ base_id: base._id }).select('anio').sort({ anio: -1 }).lean(),
    BaseEvento.countDocuments(eventFilter),
    BaseEvento.find(eventFilter).sort({ fecha_evento: -1 }).limit(5).lean()
  ]);
  const eventLines = openEvents.length
    ? openEvents.map((event) => (
      `• ${formatTelegramDate(event.fecha_evento)} — <b>${escapeTelegramValue(event.titulo_evento, 100)}</b>`
      + (event.descripcion_evento ? `: ${escapeTelegramValue(event.descripcion_evento, 180)}` : '')
    ))
    : ['No hay eventos pendientes de resolución.'];
  if (openEventCount > openEvents.length) {
    eventLines.push(`… y ${openEventCount - openEvents.length} eventos anteriores`);
  }

  const sections = [`🧊 <b>${escapeTelegramValue(base.nombre_base, 100)}</b>`];
  const generalFields = [
    formatOptionalTelegramField('Tipo', base.tipo_base, 100),
    formatOptionalTelegramField('Descripción', base.descripcion_base)
  ].filter(Boolean);
  const contactFields = [
    formatOptionalTelegramField('Comunicante', base.nombre_comunicante, 100),
    formatOptionalTelegramField('Teléfono', base.tel_comunicante, 100)
  ].filter(Boolean);
  const aisFields = [
    formatOptionalTelegramField('Recepción (RX)', base.descripcion_ais_rx),
    formatOptionalTelegramField('Transmisión (TX)', base.descripcion_ais_tx)
  ].filter(Boolean);

  if (generalFields.length) sections.push(`📋 <b>Datos generales</b>\n${generalFields.join('\n')}`);
  if (contactFields.length) sections.push(`📞 <b>Contacto</b>\n${contactFields.join('\n')}`);
  if (aisFields.length) sections.push(`📡 <b>Sistema AIS</b>\n${aisFields.join('\n')}`);
  const eventIcon = openEventCount ? '⚠️' : '✅';
  sections.push(
    `${eventIcon} <b>Eventos sin resolver (${openEventCount})</b>\n${eventLines.join('\n')}`
  );
  sections.push(
    campaigns.length
      ? '🗓️ <b>Campañas disponibles</b>\nElegí una campaña en los botones.'
      : '🗓️ No hay campañas anuales registradas.'
  );
  sections.push(`🕒 <b>Última actualización de datos:</b> ${formatBaseUpdatedDate(base)}`);
  const text = sections.join('\n\n');

  return editTelegramMessage(
    chatId,
    messageId,
    text,
    buildBaseDetailsKeyboard(base._id, campaigns, base.photos?.length || 0)
  );
}

async function mostrarCampaniaBase(chatId, messageId, baseId, year) {
  const [base, campaign, campaigns] = await Promise.all([
    Base.findById(baseId).select('+photos').lean(),
    BaseAnual.findOne({ base_id: baseId, anio: year }).lean(),
    BaseAnual.find({ base_id: baseId }).select('anio').sort({ anio: -1 }).lean()
  ]);

  if (!base) {
    return editTelegramMessage(chatId, messageId, 'No encontré esa base.', [
      [{ text: '↩️ Elegir otra base', callback_data: 'bases_consultar' }]
    ]);
  }
  if (!campaign) {
    return editTelegramMessage(
      chatId,
      messageId,
      `No hay una campaña registrada para ${escapeTelegramValue(base.nombre_base, 100)} en ${year}.`,
      buildBaseDetailsKeyboard(base._id, campaigns, base.photos?.length || 0)
    );
  }

  return editTelegramMessage(
    chatId,
    messageId,
    buildCampaignDetailsText(base, campaign),
    buildCampaignDetailsKeyboard(base, campaign, campaigns)
  );
}

async function mostrarRemitosBase(chatId, messageId, baseId, year, requestedPage = 0) {
  const [base, campaign] = await Promise.all([
    Base.findById(baseId).select('nombre_base'),
    BaseAnual.findOne({ base_id: baseId, anio: year })
      .select('remitos_entrega remitos_recepcion')
      .lean()
  ]);

  if (!base || !campaign) {
    return editTelegramMessage(chatId, messageId, 'No encontré esa base o campaña.', [
      [{ text: '↩️ Elegir otra base', callback_data: 'bases_consultar' }]
    ]);
  }

  const remitos = [
    ...(campaign.remitos_entrega || []).map((remito) => ({ ...remito, type: 'entrega' })),
    ...(campaign.remitos_recepcion || []).map((remito) => ({ ...remito, type: 'recepcion' }))
  ].sort((left, right) => new Date(right.uploadedAt) - new Date(left.uploadedAt));

  if (!remitos.length) {
    return editTelegramMessage(
      chatId,
      messageId,
      `📄 No hay remitos cargados para ${escapeHtml(base.nombre_base)} · ${formatTelegramCampaignLabel(year)}.`,
      [[{ text: '↩️ Volver a la campaña', callback_data: `bases_campania_${baseId}_${year}` }]]
    );
  }

  const pageSize = 8;
  const pageCount = Math.ceil(remitos.length / pageSize);
  const page = Math.min(Math.max(Number(requestedPage) || 0, 0), pageCount - 1);
  const currentRemitos = remitos.slice(page * pageSize, (page + 1) * pageSize);
  const keyboard = currentRemitos.map((remito) => {
    const typeLabel = remito.type === 'entrega' ? '📤 Entrega · ' : '📥 Recepción · ';
    const filename = String(remito.filename || 'remito.pdf');
    const label = filename.length > 44 ? `${filename.slice(0, 41)}...` : filename;

    return [{
      text: `${typeLabel}${label}`,
      callback_data: `r:${baseId}:${year}:${remito._id}`
    }];
  });

  const paginationButtons = [];
  if (page > 0) {
    paginationButtons.push({
      text: '⬅️ Anteriores',
      callback_data: `br:${baseId}:${year}:${page - 1}`
    });
  }
  if (page + 1 < pageCount) {
    paginationButtons.push({
      text: 'Siguientes ➡️',
      callback_data: `br:${baseId}:${year}:${page + 1}`
    });
  }
  if (paginationButtons.length) keyboard.push(paginationButtons);
  keyboard.push([{
    text: '↩️ Volver a la campaña',
    callback_data: `bases_campania_${baseId}_${year}`
  }]);

  return editTelegramMessage(
    chatId,
    messageId,
    `📄 <b>Remitos de ${escapeHtml(base.nombre_base)}</b>\nCampaña ${formatTelegramCampaignLabel(year)} · elegí un archivo para recibirlo:`,
    keyboard
  );
}

async function enviarRemitoBase(chatId, baseId, year, remitoId) {
  const [base, campaign] = await Promise.all([
    Base.findById(baseId).select('nombre_base'),
    BaseAnual.findOne({ base_id: baseId, anio: year })
  ]);

  if (!base || !campaign) {
    return bot.sendMessage(chatId, 'No encontré esa base o campaña.');
  }

  const deliveryRemito = campaign.remitos_entrega.id(remitoId);
  const receiptRemito = campaign.remitos_recepcion.id(remitoId);
  const remito = deliveryRemito || receiptRemito;
  if (!remito) return bot.sendMessage(chatId, 'Ese remito ya no está disponible.');

  const filePath = getBaseDataFilePath(remito.directory, remito.filename);
  try {
    await fs.access(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return bot.sendMessage(chatId, 'El archivo del remito no está disponible en el servidor.');
    }
    throw error;
  }

  const typeLabel = deliveryRemito ? 'Entrega' : 'Recepción';
  return bot.sendDocument(chatId, filePath, {
    caption: `🧊 ${escapeHtml(base.nombre_base)} · Campaña ${formatTelegramCampaignLabel(year)}\n📄 Remito de ${typeLabel}`,
    parse_mode: 'HTML'
  });
}

const BASE_PHOTO_CATEGORY_LABELS = {
  transmitter: 'Transmisor AIS',
  receiver: 'Receptor AIS',
  transmitter_antenna: 'Antena del transmisor',
  receiver_antenna: 'Antena del receptor',
  meteo: 'Meteo',
  base: 'Base',
  other: 'Otra foto'
};

async function mostrarFotosBase(chatId, messageId, baseId, requestedPage = 0) {
  const base = await Base.findById(baseId).select('+photos').lean();
  if (!base) {
    return editTelegramMessage(chatId, messageId, 'No encontré esa base.', [
      [{ text: '↩️ Elegir otra base', callback_data: 'bases_consultar' }]
    ]);
  }

  const photos = base.photos || [];
  if (!photos.length) {
    return editTelegramMessage(
      chatId,
      messageId,
      `🖼️ No hay fotos cargadas para ${escapeTelegramValue(base.nombre_base, 100)}.`,
      [[{ text: '↩️ Volver a la base', callback_data: `bases_base_${base._id}` }]]
    );
  }

  const pageSize = 8;
  const pageCount = Math.ceil(photos.length / pageSize);
  const page = Math.min(Math.max(Number(requestedPage) || 0, 0), pageCount - 1);
  const pagePhotos = photos.slice(page * pageSize, (page + 1) * pageSize);
  const buttons = pagePhotos.map((photo) => {
    const category = BASE_PHOTO_CATEGORY_LABELS[photo.category] || 'Foto';
    const filename = photo.originalName || category;
    const label = `${category}: ${filename}`;
    return {
      text: label.length > 60 ? `${label.slice(0, 57)}...` : label,
      callback_data: `bases_foto_${base._id}_${photo._id}`
    };
  });
  const keyboard = [];
  if (pagePhotos.length > 1) {
    keyboard.push([{
      text: `📸 Enviar estas ${pagePhotos.length} fotos juntas`,
      callback_data: `bases_album_${base._id}_${page}`
    }]);
  }
  keyboard.push(...buttons.map((button) => [button]));
  const paginationButtons = [];
  if (page > 0) {
    paginationButtons.push({
      text: '⬅️ Anteriores',
      callback_data: `bases_fotos_${base._id}_${page - 1}`
    });
  }
  if (page < pageCount - 1) {
    paginationButtons.push({
      text: 'Siguientes ➡️',
      callback_data: `bases_fotos_${base._id}_${page + 1}`
    });
  }
  if (paginationButtons.length) keyboard.push(paginationButtons);
  keyboard.push([{ text: '↩️ Volver a la base', callback_data: `bases_base_${base._id}` }]);
  return editTelegramMessage(
    chatId,
    messageId,
    `🖼️ <b>Fotos de ${escapeTelegramValue(base.nombre_base, 100)}</b>\nElegí una foto o enviá la página como álbum (${page + 1}/${pageCount}):`,
    keyboard
  );
}

function getBasePhotoCaption(baseName, photo, includeBaseName = true) {
  const category = BASE_PHOTO_CATEGORY_LABELS[photo.category] || 'Foto de la base';
  const photoDescription = `${escapeHtml(category)} · ${escapeHtml(photo.originalName)}`;
  return includeBaseName
    ? `🧊 ${escapeHtml(baseName)}\n${photoDescription}`
    : photoDescription;
}

async function enviarFotoBase(chatId, baseId, photoId) {
  const base = await Base.findById(baseId).select('+photos');
  if (!base) return bot.sendMessage(chatId, 'No encontré esa base.');

  const photo = base.photos.id(photoId);
  if (!photo) return bot.sendMessage(chatId, 'Esa foto ya no está disponible en la galería.');

  const photoPath = getStoredPhotoPath(photo.filename);
  try {
    await fs.access(photoPath);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return bot.sendMessage(chatId, 'El archivo de esa foto no está disponible en el servidor.');
    }
    throw error;
  }

  return bot.sendPhoto(chatId, photoPath, {
    caption: getBasePhotoCaption(base.nombre_base, photo),
    parse_mode: 'HTML'
  });
}

async function enviarAlbumFotosBase(chatId, baseId, requestedPage = 0) {
  const base = await Base.findById(baseId).select('+photos');
  if (!base) return bot.sendMessage(chatId, 'No encontré esa base.');

  const photos = base.photos || [];
  const pageSize = 8;
  const pageCount = Math.ceil(photos.length / pageSize);
  if (!pageCount) return bot.sendMessage(chatId, 'No hay fotos cargadas para esa base.');

  const page = Math.min(Math.max(Number(requestedPage) || 0, 0), pageCount - 1);
  const pagePhotos = photos.slice(page * pageSize, (page + 1) * pageSize);
  const availablePhotos = [];
  let missingCount = 0;

  for (const photo of pagePhotos) {
    const photoPath = getStoredPhotoPath(photo.filename);
    try {
      await fs.access(photoPath);
      availablePhotos.push({ photo, photoPath });
    } catch (error) {
      if (error.code === 'ENOENT') {
        missingCount += 1;
        continue;
      }
      throw error;
    }
  }

  if (!availablePhotos.length) {
    return bot.sendMessage(chatId, 'No se encontraron archivos disponibles para esta página de fotos.');
  }

  let result;
  if (availablePhotos.length === 1) {
    const [{ photo, photoPath }] = availablePhotos;
    result = await bot.sendPhoto(chatId, photoPath, {
      caption: getBasePhotoCaption(base.nombre_base, photo),
      parse_mode: 'HTML'
    });
  } else {
    const media = availablePhotos.map(({ photo, photoPath }, index) => ({
      type: 'photo',
      media: photoPath,
      caption: getBasePhotoCaption(base.nombre_base, photo, index === 0),
      parse_mode: 'HTML'
    }));
    result = await bot.sendMediaGroup(chatId, media);
  }

  if (missingCount) {
    await bot.sendMessage(
      chatId,
      `Envié las fotos disponibles; ${missingCount} archivo${missingCount === 1 ? '' : 's'} no se encontró${missingCount === 1 ? '' : 'n'} en el servidor.`
    );
  }
  return result;
}

function buildSummaryKeyboard(years) {
  const yearButtons = years.map((year) => ({
    text: formatTelegramCampaignLabel(year, true),
    callback_data: `bases_resumen_anio_${year}`
  }));
  const keyboard = chunkInlineButtons(yearButtons, 3);
  keyboard.push([{ text: '↩️ Menú de bases', callback_data: 'menu_bases' }]);
  return keyboard;
}

async function mostrarSelectorAnioResumen(chatId, messageId) {
  const years = (await BaseAnual.distinct('anio'))
    .map(Number)
    .filter(Number.isInteger)
    .sort((left, right) => right - left);

  if (!years.length) {
    return mostrarResumenBases(chatId, messageId, null, []);
  }

  return editTelegramMessage(
    chatId,
    messageId,
    '📊 <b>Resumen general</b>\nElegí una campaña para consultar:',
    buildSummaryKeyboard(years)
  );
}

async function mostrarResumenBases(chatId, messageId, year, years) {
  const [bases, campaigns, eventCounts] = await Promise.all([
    Base.find({}).select('nombre_base').sort({ nombre_base: 1 }).lean(),
    year === null ? [] : BaseAnual.find({ anio: year }).select('base_id estado_campania enviado').lean(),
    BaseEvento.aggregate([
      { $match: { fecha_resolucion: null } },
      { $group: { _id: '$base_id', count: { $sum: 1 } } }
    ])
  ]);

  const campaignByBase = new Map(campaigns.map((campaign) => [String(campaign.base_id), campaign]));
  const eventsByBase = new Map(eventCounts.map((entry) => [String(entry._id), entry.count]));
  const totalOpenEvents = eventCounts.reduce((sum, entry) => sum + entry.count, 0);
  const rows = bases.slice(0, 25).map((base) => {
    const campaign = campaignByBase.get(String(base._id));
    const status = campaign
      ? getCampaignStatus(campaign)
      : (year === null ? 'Sin campaña registrada' : 'Sin campaña en ese año');
    const openEvents = eventsByBase.get(String(base._id)) || 0;
    return `• ${escapeTelegramValue(base.nombre_base, 40)} — ${escapeTelegramValue(status, 80)} · ${openEvents} eventos pendientes`;
  });
  if (bases.length > 25) rows.push(`… y ${bases.length - 25} bases más`);

  const heading = year === null
    ? 'Resumen general de bases'
    : `Resumen general · Campaña ${formatTelegramCampaignLabel(year, true)}`;
  const text = [
    `🧊 <b>${heading}</b>`,
    `Bases registradas: ${bases.length}`,
    `Eventos pendientes de resolución: ${totalOpenEvents}`,
    '',
    ...rows
  ].join('\n');

  return editTelegramMessage(chatId, messageId, text, buildSummaryKeyboard(years));
}

function clearPendingFlows(chatId) {
  pendingExpirations.delete(chatId);
  pendingTaskDrafts.delete(chatId);
  pendingLinkCodes.delete(chatId);
  userSessions.delete(chatId);
}

async function cancelPendingFlow(chatId, messageId) {
  clearPendingFlows(chatId);
  const user = await User.findOne({ telegramChatId: String(chatId) }).select('_id').lean();
  const message = '🔄 Se canceló la acción actual. ¿Qué te gustaría hacer?';

  if (user) return mostrarMenu(chatId, message, messageId);

  const options = {
    reply_markup: {
      inline_keyboard: [[{ text: 'ℹ️ Cómo volver a vincular', callback_data: 'registrar_chatid' }]]
    }
  };
  if (messageId) {
    return bot.editMessageText(
      `${message}\nCuando quieras, enviá /vincular para empezar de nuevo.`,
      { chat_id: chatId, message_id: messageId, ...options }
    );
  }
  return bot.sendMessage(
    chatId,
    `${message}\nCuando quieras, enviá /vincular para empezar de nuevo.`,
    options
  );
}

async function sendTaskSummary(chatId, username) {
  const taskFilter = { $or: [{ assignedTo: username }, { creator: username }] };
  const [total, pending, inProgress, finished, tasks] = await Promise.all([
    Task.countDocuments(taskFilter),
    Task.countDocuments({ ...taskFilter, status: 'No iniciada' }),
    Task.countDocuments({ ...taskFilter, status: 'En proceso' }),
    Task.countDocuments({ ...taskFilter, status: 'Finalizada' }),
    Task.find(taskFilter).sort({ updatedAt: -1 }).limit(5)
  ]);

  const summaryText = [
    '📊 <b>Resumen rápido de tareas</b>',
    '',
    `Total: ${total}`,
    `No iniciada: ${pending}`,
    `En proceso: ${inProgress}`,
    `Finalizada: ${finished}`,
    '',
    total ? 'Últimas tareas:' : 'No hay tareas registradas.'
  ].join('\n');

  if (!total) {
    return bot.sendMessage(chatId, summaryText, { parse_mode: 'HTML' });
  }

  const taskLines = tasks
    .map(task => `• ${escapeHtml(task.title)} (${escapeHtml(task.status)})`)
    .join('\n');
  return bot.sendMessage(chatId, `${summaryText}\n\n${taskLines}`, { parse_mode: 'HTML' });
}

async function sendDailyDigest(chatId, username) {
  const tasks = await Task.find({
    $or: [{ assignedTo: username }, { creator: username }]
  }).sort({ updatedAt: -1 });

  if (!tasks.length) {
    return bot.sendMessage(chatId, '📭 No tenés tareas registradas para el resumen diario.');
  }

  const openTasks = tasks.filter(task => task.status !== 'Finalizada');
  if (!openTasks.length) {
    return bot.sendMessage(chatId, '✅ No tenés tareas pendientes. Todo está cerrado para hoy.');
  }

  const priorityOrder = { Urgente: 0, Alta: 1, Media: 2, Baja: 3 };
  const sorted = [...openTasks].sort((a, b) => {
    const byPriority = (priorityOrder[a.importance] ?? 99) - (priorityOrder[b.importance] ?? 99);
    if (byPriority !== 0) return byPriority;
    if (!a.notifyAssignedDate || !b.notifyAssignedDate) return 0;
    return new Date(a.notifyAssignedDate) - new Date(b.notifyAssignedDate);
  });

  const top = sorted.slice(0, 5);
  const lines = top.map(task => {
    const dueText = task.notifyAssignedDate ? ` • vence ${escapeHtml(task.notifyAssignedDate)}` : '';
    return `• ${escapeHtml(task.title)} [${escapeHtml(task.status)}] [${escapeHtml(task.importance)}]${dueText}`;
  }).join('\n');

  const message = [
    '📅 <b>Resumen diario</b>',
    '',
    `Tareas abiertas: ${openTasks.length}`,
    '',
    lines
  ].join('\n');

  return bot.sendMessage(chatId, message, { parse_mode: 'HTML' });
}

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  return withPersistentChatState(chatId, async () => {
    const user = await User.findOne({ telegramChatId: String(chatId) });
    if (user) {
      return mostrarMenu(chatId, `👋 Hola ${user.username}. ¿Qué querés hacer hoy?`);
    }

    await bot.sendMessage(chatId, '👋 ¡Bienvenido! Vinculá tu cuenta desde la plataforma para usar el bot.');
    return bot.sendMessage(chatId, 'En la plataforma generá un código y luego enviá /vincular para asociar tu cuenta.', {
      reply_markup: {
        inline_keyboard: [[{ text: '🔗 Cómo vincular mi cuenta', callback_data: 'registrar_chatid' }]]
      }
    });
  });
});

bot.onText(/\/vincular/, async (msg) => {
  const chatId = msg.chat.id;
  if (msg.chat.type !== 'private') {
    return bot.sendMessage(chatId, 'Por seguridad, vinculá tu cuenta en un chat privado con el bot.');
  }
  return withPersistentChatState(chatId, async () => {
    pendingLinkCodes.set(chatId, true);
    return sendCancelablePrompt(chatId, 'Pegá el código de un solo uso generado desde tu perfil en la plataforma. Vence en 10 minutos.');
  });
});

bot.onText(/\/help/, async (msg) => {
  const chatId = msg.chat.id;
  const helpText = [
    '📘 Ayuda del bot DYB',
    '',
    '/start - volver al menú principal',
    '/help - ver esta ayuda',
    '/cancel - cancelar la acción actual',
    '/perfil - ver tu perfil',
    '/vincular - asociar tu cuenta con un código de la plataforma',
    '',
    'También podés usar los botones del menú para:',
    '• abrir la plataforma',
    '• consultar y crear tareas',
    '• consultar vencimientos y configurar alertas',
    '• buscar soluciones técnicas',
    '• consultar bases antárticas, campañas y eventos',
    '• solicitar remitos de entrega y recepción de campañas'
  ].join('\n');

  return bot.sendMessage(chatId, helpText);
});

bot.onText(/\/cancel/, async (msg) => {
  const chatId = msg.chat.id;
  return withPersistentChatState(chatId, async () => {
    return cancelPendingFlow(chatId);
  });
});

bot.onText(/\/perfil|\/profile/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const user = await User.findOne({ telegramChatId: String(chatId) });

    if (!user) {
      return bot.sendMessage(chatId, '❌ Todavía no estás registrado en el bot. Usá /start para vincularte.');
    }

    return bot.sendMessage(chatId,
      `👤 <b>Perfil</b>\n\nUsuario: ${escapeHtml(user.username)}\nRol: ${escapeHtml(user.role || 'user')}\nEmail: ${escapeHtml(user.email || 'No informado')}`,
      { parse_mode: 'HTML' }
    );
  } catch (error) {
    console.error('Error al consultar perfil de Telegram:', error);
    return bot.sendMessage(chatId, '❌ No se pudo obtener tu perfil.');
  }
});

bot.onText(/\/mis_tareas|\/my_tasks/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const user = await User.findOne({ telegramChatId: String(chatId) });

    if (!user) {
      return bot.sendMessage(chatId, '❌ Todavía no estás registrado.');
    }

    const tareas = await Task.find({
      $or: [{ assignedTo: user.username }, { creator: user.username }]
    }).sort({ createdAt: -1 }).limit(10);

    if (!tareas.length) {
      return bot.sendMessage(chatId, '📭 No tenés tareas para mostrar.');
    }

    const summary = tareas.map(task => `• ${escapeHtml(task.title)} (${escapeHtml(task.status)}) - ${escapeHtml(task.importance)}`).join('\n');
    return bot.sendMessage(chatId, `📝 <b>Tus tareas recientes</b>\n\n${summary}`, { parse_mode: 'HTML' });
  } catch (error) {
    console.error('Error al consultar tareas de Telegram:', error);
    return bot.sendMessage(chatId, '❌ No se pudieron obtener tus tareas.');
  }
});

bot.onText(/\/resumen|\/summary|\/resumen_hoy|\/daily_digest/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const user = await User.findOne({ telegramChatId: String(chatId) });

    if (!user) {
      return bot.sendMessage(chatId, '❌ Todavía no estás registrado.');
    }

    return await sendDailyDigest(chatId, user.username);
  } catch (error) {
    console.error('Error al generar resumen de Telegram:', error);
    return bot.sendMessage(chatId, '❌ No se pudo generar el resumen.');
  }
});

bot.onText(/\/mis_alertas|\/mis_notificaciones/, async (msg) => {
  const chatId = msg.chat.id;
  try {
    const user = await User.findOne({ telegramChatId: String(chatId) });
    if (!user) return bot.sendMessage(chatId, '❌ No estás registrado.');

    const expirations = await Expiration.find({ assignedTo: user.username }).sort({ expirationDate: 1 });
    if (!expirations.length) return bot.sendMessage(chatId, '📭 No tenés vencimientos asignados.');

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const getStatus = (exp) => {
      if (!exp.expirationDate) return 'sin-fecha';
      const target = new Date(`${exp.expirationDate}T${exp.expirationTime || '10:00'}`);
      const diffMs = target.getTime() - today.getTime();
      const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      if (target < today) return 'vencida';
      if (diffDays <= 10) return 'proxima';
      return 'activa';
    };

    const mensajes = expirations.map(exp => {
      const status = getStatus(exp);
      const statusIcon = status === 'vencida' ? '⚠️' : status === 'proxima' ? '🔥' : '✅';
      const r = exp.reminders || { onExpiration: true, tenDaysBefore: true, customDaysBefore: null };
      const parts = [];
      if (r.tenDaysBefore) parts.push('10d');
      if (r.customDaysBefore) parts.push(`${r.customDaysBefore}d`);
      const badge = parts.length ? ` [${parts.join(' • ')}]` : ' [venc]';
      
      const telegramOn = user.notificationPreferences?.telegram !== false ? '📱' : '📵';
      const emailOn = user.notificationPreferences?.email ? '📧' : '📵';
      
      return `${statusIcon} <b>${escapeHtml(exp.title)}</b>${badge}\n   ${telegramOn} Telegram  ${emailOn} Email\n   📅 ${exp.expirationDate} ${exp.expirationTime || '10:00'}`;
    }).join('\n\n');

    return bot.sendMessage(chatId, `🔔 <b>Tus alertas configuradas</b>\n\n${mensajes}\n\n_Tocá un vencimiento para cambiar canales:_`, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: expirations.slice(0, 10).map(exp => ([
          { text: `🔔 ${exp.title.slice(0, 30)}`, callback_data: `exp_alerts_${exp._id}` }
        ]))
      }
    });
  } catch (error) {
    console.error('Error en /mis_alertas:', error);
    return bot.sendMessage(chatId, '❌ No se pudieron obtener tus alertas.');
  }
});

/* MENSAJES DE TEXTO GENERALES */
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();
  if (!text) return;
  if (text.startsWith('/')) return;

  return withPersistentChatState(chatId, async () => {
    const telegramId = msg.from?.id ? String(msg.from.id) : undefined;
    console.log('Ingreso a message');

    if (text.toLowerCase() === 'menu' || text.toLowerCase() === 'mostrar menu') {
      return mostrarMenu(chatId, '📋 Menú principal');
    }

    const session = userSessions.get(chatId) || {};

    if (pendingLinkCodes.has(chatId)) {
      if (msg.chat.type !== 'private') {
        return sendCancelablePrompt(chatId, 'Por seguridad, enviá el código en un chat privado con el bot.');
      }

      const codeHash = crypto.createHash('sha256').update(text.replace(/\s+/g, '').toUpperCase()).digest('hex');
      const user = await User.findOne({
        telegramLinkTokenHash: codeHash,
        telegramLinkTokenExpiresAt: { $gt: new Date() }
      }).select('+telegramLinkTokenHash +telegramLinkTokenExpiresAt');

      if (!user) {
        return sendCancelablePrompt(chatId, '❌ El código no es válido o venció. Generá uno nuevo desde la plataforma.');
      }

      const chatAlreadyLinked = await User.findOne({
        telegramChatId: String(chatId),
        _id: { $ne: user._id }
      });
      if (chatAlreadyLinked) {
        pendingLinkCodes.delete(chatId);
        return bot.sendMessage(chatId, '❌ Este chat ya está vinculado a otra cuenta. Contactá al administrador.');
      }
      if (telegramId) {
        const telegramAccountLinked = await User.findOne({
          telegramId,
          _id: { $ne: user._id }
        });
        if (telegramAccountLinked) {
          pendingLinkCodes.delete(chatId);
          return bot.sendMessage(chatId, '❌ Esta cuenta de Telegram ya está vinculada a otro usuario.');
        }
      }

      user.telegramChatId = String(chatId);
      if (telegramId) user.telegramId = telegramId;
      user.telegramLinkTokenHash = null;
      user.telegramLinkTokenExpiresAt = null;
      await user.save();

      pendingLinkCodes.delete(chatId);
      return bot.sendMessage(chatId, `✅ Cuenta vinculada correctamente. ¡Hola, ${escapeHtml(user.username)}!`);
    }

    if (pendingTaskDrafts.has(chatId)) {
      const draft = pendingTaskDrafts.get(chatId);
      const user = await User.findOne({ telegramChatId: String(chatId) });

      if (!user) {
        pendingTaskDrafts.delete(chatId);
        return bot.sendMessage(chatId, '❌ No estás registrado. Vinculá tu cuenta primero.');
      }

      if (draft.step === 'title') {
        draft.title = text;
        draft.step = 'description';
        pendingTaskDrafts.set(chatId, draft);
        return sendCancelablePrompt(chatId, '📝 Ingresá la descripción de la tarea:');
      }

      if (draft.step === 'description') {
        draft.description = text;
        const task = new Task({
          title: draft.title,
          description: draft.description,
          assignedTo: [user.username],
          creator: user.username
        });
        await task.save();
        pendingTaskDrafts.delete(chatId);
        const displayedTitle = task.title.length > 120 ? `${task.title.slice(0, 117)}...` : task.title;
        return bot.sendMessage(
          chatId,
          `✅ Tarea creada: ${displayedTitle}\n\nQuedó asignada a vos, con prioridad Media y estado No iniciada. Para terminar de completarla, abrí la plataforma y completá los asignados, la fecha de vencimiento, la prioridad y los avisos.`,
          {
            reply_markup: {
              inline_keyboard: [[{ text: '🌐 Abrir la plataforma', url: PLATFORM_URL }]]
            }
          }
        );
      }

      if (draft.step === 'priority') {
        const priorities = { baja: 'Baja', media: 'Media', alta: 'Alta', urgente: 'Urgente' };
        const importance = priorities[text.toLowerCase()];
        if (!importance) return sendCancelablePrompt(chatId, '❌ Prioridad inválida. Elegí Baja, Media, Alta o Urgente.');
        draft.importance = importance;
        draft.step = 'date';
        pendingTaskDrafts.set(chatId, draft);
        return sendCancelablePrompt(chatId, '📅 Ingresá la fecha de vencimiento (AAAA-MM-DD):');
      }

      if (draft.step === 'date') {
        if (!isTodayOrFuture(text)) {
          return sendCancelablePrompt(chatId, '❌ Fecha inválida o anterior a hoy. Usá AAAA-MM-DD.');
        }
        draft.notifyAssignedDate = text;
        draft.step = 'time';
        pendingTaskDrafts.set(chatId, draft);
        return sendCancelablePrompt(chatId, '⏰ Ingresá la hora (HH:mm), o enviá - para usar 10:00.');
      }

      if (draft.step === 'time') {
        if (text !== '-' && !isValidTime(text)) {
          return sendCancelablePrompt(chatId, '❌ Hora inválida. Usá HH:mm (por ejemplo 09:30) o - para 10:00.');
        }
        draft.notifyAssignedTime = text === '-' ? '10:00' : text;
        draft.step = 'assignees';
        pendingTaskDrafts.set(chatId, draft);
        return sendCancelablePrompt(chatId, '👥 Ingresá usuarios asignados separados por coma, o - para asignártela a vos.');
      }

      if (draft.step === 'assignees') {
        const assignedTo = await resolveAssignedUsers(text, user.username);
        if (!assignedTo) {
          return sendCancelablePrompt(chatId, '❌ No encontré todos esos usuarios. Ingresá sus nombres exactos separados por coma, o - para asignártela a vos.');
        }
        draft.assignedTo = assignedTo;
        draft.step = 'whatsapp';
        pendingTaskDrafts.set(chatId, draft);
        return sendCancelablePrompt(chatId, '📲 Avisos por WhatsApp: 0 ninguno, 1 creador, 2 asignados, 3 ambos.');
      }

      if (draft.step === 'whatsapp') {
        const whatsappOptions = {
          '0': [false, false],
          '1': [true, false],
          '2': [false, true],
          '3': [true, true]
        };
        const selectedOption = whatsappOptions[text];
        if (!selectedOption) {
          return sendCancelablePrompt(chatId, '❌ Elegí 0, 1, 2 o 3 para configurar los avisos.');
        }
        [draft.sendWhatsAppOwner, draft.sendWhatsAppAssignedTo] = selectedOption;
        draft.step = 'confirm';
        pendingTaskDrafts.set(chatId, draft);
        return bot.sendMessage(
          chatId,
          `Confirmá la tarea:\n<b>${escapeHtml(draft.title)}</b>\nPrioridad: ${draft.importance}\nFecha: ${draft.notifyAssignedDate} ${draft.notifyAssignedTime}\nAsignados: ${escapeHtml(draft.assignedTo.join(', '))}\nAviso WhatsApp al creador: ${draft.sendWhatsAppOwner ? 'sí' : 'no'}\nAviso WhatsApp a asignados: ${draft.sendWhatsAppAssignedTo ? 'sí' : 'no'}`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[
                { text: '✅ Crear tarea', callback_data: 'confirm_task_create' },
                { text: 'Cancelar', callback_data: 'cancel_task_create' }
              ]]
            }
          }
        );
      }
    }

    if (pendingExpirations.has(chatId)) {
      const draft = pendingExpirations.get(chatId);
      const user = await User.findOne({ telegramChatId: String(chatId) });

      if (!user) {
        pendingExpirations.delete(chatId);
        return bot.sendMessage(chatId, '❌ No estás registrado. Vinculá tu cuenta primero.');
      }

      if (draft.step === 'title') {
        draft.title = text;
        draft.step = 'date';
        pendingExpirations.set(chatId, draft);
        return sendCancelablePrompt(chatId, '📅 Ingresá la fecha de vencimiento (AAAAMMDD, ej: 20251231):');
      }

      if (draft.step === 'description') {
        draft.description = text === '-' ? '' : text;
        draft.step = 'date';
        pendingExpirations.set(chatId, draft);
        return sendCancelablePrompt(chatId, '📅 Ingresá la fecha de vencimiento (AAAAMMDD, ej: 20251231):');
      }

      if (draft.step === 'date') {
        // Parsear AAAAMMDD
        if (!/^\d{8}$/.test(text)) {
          return sendCancelablePrompt(chatId, '❌ Formato inválido. Usá 8 dígitos: AAAAMMDD (ej: 20251231).');
        }
        const year = parseInt(text.slice(0, 4), 10);
        const month = parseInt(text.slice(4, 6), 10);
        const day = parseInt(text.slice(6, 8), 10);
        const formattedDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        
        // Validar fecha real
        const testDate = new Date(year, month - 1, day);
        if (testDate.getFullYear() !== year || testDate.getMonth() !== month - 1 || testDate.getDate() !== day) {
          return sendCancelablePrompt(chatId, '❌ Fecha inválida. Verificá día/mes.');
        }
        
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        if (testDate < today) {
          return sendCancelablePrompt(chatId, '❌ La fecha no puede ser anterior a hoy.');
        }
        
        // Crear directamente - asignar a uno mismo
        draft.expirationDate = formattedDate;
        draft.expirationTime = '10:00';
        draft.reminders = { onExpiration: true, tenDaysBefore: true, customDaysBefore: null };
        draft.assignedTo = [user.username];
        
        const expiration = new Expiration({
          title: draft.title,
          description: draft.description,
          expirationDate: draft.expirationDate,
          expirationTime: draft.expirationTime,
          reminders: draft.reminders,
          assignedTo: draft.assignedTo
        });
        await expiration.save();
        pendingExpirations.delete(chatId);
        const displayedTitle = expiration.title.length > 120
          ? `${expiration.title.slice(0, 117)}...`
          : expiration.title;
        return bot.sendMessage(chatId, 
          `✅ Vencimiento creado: <b>${escapeHtml(displayedTitle)}</b>\n📅 ${expiration.expirationDate} ${expiration.expirationTime}\n👤 Asignado a: ${escapeHtml(user.username)}\n🔔 Recordatorios: 10 días antes + al vencer\n\nPara terminar de completarlo, abrí la plataforma y agregá la descripción o datos del proveedor, ajustá la hora o los recordatorios y sumá a otros usuarios si hace falta.`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[{ text: '🌐 Abrir la plataforma', url: PLATFORM_URL }]]
            }
          }
        );
      }
    }



  /* BÚSQUEDA DE SOLUCIONES TÉCNICAS */
      if (session.awaitingSearchQuery) {
        const words = text
          .split(' ')
          .map(word => word.trim())
          .filter(word => word.length > 0);

        if (words.length === 0) {
          session.awaitingSearchQuery = false;
          userSessions.set(chatId, session);
          return await sendCancelablePrompt(chatId, '❌ Por favor, ingresá al menos una palabra válida para buscar. (La busqueda se realizará en cualquiera de los siguientes campos de la solución técnica: Titulo, Contenido, Notas y referencia');
        }

        // Lista de campos donde buscar (igual que en la web)
        const searchFields = ['title', 'content', 'document_ref', 'notes'];

        // Creamos criterios de búsqueda que exigen que todas las palabras estén en al menos uno de los campos
        const searchCriteria = words.map(word => ({
          $or: searchFields.map(field => ({
            [field]: { $regex: escapeRegex(word), $options: 'i' }
          }))
        }));

        try {
          const results = await Solution.find({ $and: searchCriteria }).limit(10);

          if (results.length === 0) {
            session.awaitingSearchQuery = false;
            userSessions.set(chatId, session);
            return await sendCancelablePrompt(chatId, '❌ No se encontraron soluciones técnicas con esos términos.');
          }

          session.searchResults = results.map((solution) => String(solution._id));
          session.awaitingSearchQuery = false;
          session.awaitingSelection = true;
          userSessions.set(chatId, session);

          const buttons = results.map((s, i) => [{
            text: s.title.slice(0, 64),
            callback_data: `select_solution_${i}`
          }]);

          await sendCancelablePrompt(chatId, '📄 Seleccioná una solución técnica:', {
            reply_markup: { inline_keyboard: buttons }
          });

        } catch (error) {
          console.error('Error en búsqueda de Telegram:', error);
          session.awaitingSearchQuery = false;
          userSessions.set(chatId, session);
          return await sendCancelablePrompt(chatId, '⚠️ Ocurrió un error al buscar. Intentá de nuevo.');
        }

        return;
      }


  

  /* MENÚ POR DEFECTO */
    return bot.sendMessage(chatId, '📋 ¿Querés ver las opciones disponibles?', {
      reply_markup: {
        inline_keyboard: [[{ text: 'Mostrar menú', callback_data: 'mostrar_menu' }]]
      }
    });
  });
});


/* CALLBACKS */
bot.on('callback_query', async (query) => {
  const chatId = query.message?.chat?.id;
  if (!chatId) return;

  try {
    await bot.answerCallbackQuery(query.id);
  } catch (error) {
    console.error('No se pudo responder el botón de Telegram:', error.message);
  }

  return withPersistentChatState(chatId, async () => {
    const data = query.data || '';
    const session = userSessions.get(chatId) || {};

    if (data === 'registrar_chatid') {
      return bot.sendMessage(chatId, 'Generá un código de un solo uso desde la plataforma y enviá /vincular para asociar tu cuenta.');
    }

    if (data === 'cancel_flow' || data === 'cancel_task_create') {
      return cancelPendingFlow(chatId, query.message.message_id);
    }

    const user = await User.findOne({ telegramChatId: String(chatId) });
    if (!user) {
      return bot.sendMessage(chatId, '❌ No estás registrado. Generá un código desde la plataforma y enviá /vincular para asociar tu cuenta.');
    }

  if (data === 'mostrar_menu') {
    return mostrarMenu(chatId, '📋 Menú principal', query.message.message_id);
  }

  if (data === 'menu_tareas' || data === 'menu_vencimientos' || data === 'menu_bases') {
    const menuName = {
      menu_tareas: 'tasks',
      menu_vencimientos: 'expirations',
      menu_bases: 'bases'
    }[data];
    return mostrarSubmenu(chatId, query.message.message_id, menuName);
  }

  if (data === 'bases_consultar') {
    return mostrarBasesDisponibles(chatId, query.message.message_id);
  }

  if (data === 'bases_resumen') {
    return mostrarSelectorAnioResumen(chatId, query.message.message_id);
  }

  const summaryYearMatch = data.match(/^bases_resumen_anio_(\d{4})$/);
  if (summaryYearMatch) {
    const years = (await BaseAnual.distinct('anio'))
      .map(Number)
      .filter(Number.isInteger)
      .sort((left, right) => right - left);
    return mostrarResumenBases(
      chatId,
      query.message.message_id,
      Number(summaryYearMatch[1]),
      years
    );
  }

  const baseMatch = data.match(/^bases_base_([a-f\d]{24})$/i);
  if (baseMatch) {
    return mostrarBase(chatId, query.message.message_id, baseMatch[1]);
  }

  const campaignMatch = data.match(/^bases_campania_([a-f\d]{24})_(\d{4})$/i);
  if (campaignMatch) {
    return mostrarCampaniaBase(
      chatId,
      query.message.message_id,
      campaignMatch[1],
      Number(campaignMatch[2])
    );
  }

  const campaignRemitosMatch = data.match(/^bases_remitos_([a-f\d]{24})_(\d{4})$/i);
  if (campaignRemitosMatch) {
    if (!canAccessBaseAIS(user)) {
      return bot.sendMessage(chatId, '❌ No tenés permisos para consultar remitos de bases.');
    }
    return mostrarRemitosBase(
      chatId,
      query.message.message_id,
      campaignRemitosMatch[1],
      Number(campaignRemitosMatch[2])
    );
  }

  const remitoPageMatch = data.match(/^br:([a-f\d]{24}):(\d{4}):(\d+)$/i);
  if (remitoPageMatch) {
    if (!canAccessBaseAIS(user)) {
      return bot.sendMessage(chatId, '❌ No tenés permisos para consultar remitos de bases.');
    }
    return mostrarRemitosBase(
      chatId,
      query.message.message_id,
      remitoPageMatch[1],
      Number(remitoPageMatch[2]),
      Number(remitoPageMatch[3])
    );
  }

  const remitoMatch = data.match(/^r:([a-f\d]{24}):(\d{4}):([a-f\d]{24})$/i);
  if (remitoMatch) {
    if (!canAccessBaseAIS(user)) {
      return bot.sendMessage(chatId, '❌ No tenés permisos para descargar remitos de bases.');
    }
    return enviarRemitoBase(
      chatId,
      remitoMatch[1],
      Number(remitoMatch[2]),
      remitoMatch[3]
    );
  }

  const basePhotosMatch = data.match(/^bases_fotos_([a-f\d]{24})(?:_(\d+))?$/i);
  if (basePhotosMatch) {
    return mostrarFotosBase(
      chatId,
      query.message.message_id,
      basePhotosMatch[1],
      Number(basePhotosMatch[2] || 0)
    );
  }

  const baseAlbumMatch = data.match(/^bases_album_([a-f\d]{24})_(\d+)$/i);
  if (baseAlbumMatch) {
    return enviarAlbumFotosBase(chatId, baseAlbumMatch[1], Number(baseAlbumMatch[2]));
  }

  const basePhotoMatch = data.match(/^bases_foto_([a-f\d]{24})_([a-f\d]{24})$/i);
  if (basePhotoMatch) {
    return enviarFotoBase(chatId, basePhotoMatch[1], basePhotoMatch[2]);
  }

  if (data === '/mis_alertas') {
    const msg = { chat: { id: chatId } };
    return bot.emit('message', { ...msg, text: '/mis_alertas' });
  }

  if (data === 'enlace_web') {
    return bot.sendMessage(chatId, '🌐 Abrí la plataforma desde este botón:', {
      reply_markup: {
        inline_keyboard: [[{ text: 'Abrir la plataforma', url: PLATFORM_URL }]]
      }
    });
  }

  if (data.startsWith('ver_tarea_')) {
    const index = parseInt(data.split('_').pop());
    const taskId = session?.tareas?.[index];
    const tarea = taskId
      ? await Task.findOne({
          _id: taskId,
          $or: [{ assignedTo: user.username }, { creator: user.username }]
        })
      : null;
  
    if (!tarea) return bot.sendMessage(chatId, '❌ No se pudo encontrar esa tarea.');

    const statusButtons = [
      [{ text: 'No iniciada', callback_data: `tarea_estado_${tarea._id}_No_iniciada` }],
      [{ text: 'En proceso', callback_data: `tarea_estado_${tarea._id}_En_proceso` }],
      [{ text: 'Finalizada', callback_data: `tarea_estado_${tarea._id}_Finalizada` }]
    ];

    const priorityButtons = [
      [{ text: 'Urgente', callback_data: `tarea_prioridad_${tarea._id}_Urgente` }],
      [{ text: 'Alta', callback_data: `tarea_prioridad_${tarea._id}_Alta` }],
      [{ text: 'Media', callback_data: `tarea_prioridad_${tarea._id}_Media` }],
      [{ text: 'Baja', callback_data: `tarea_prioridad_${tarea._id}_Baja` }]
    ];
    
    return bot.sendMessage(chatId,
      `📌 <b>${escapeHtml(tarea.title)}</b>\n📝 ${escapeHtml(tarea.description || 'Sin descripción')}\n🔥 <b>Importancia:</b> ${escapeHtml(tarea.importance)}\n📊 <b>Estado:</b> ${escapeHtml(tarea.status)}`,
      {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [...statusButtons, ...priorityButtons] }
      }
    );
  }

  if (data === 'filtrar_tareas') {
    const tareas = await Task.find({
      $or: [{ assignedTo: user.username }, { creator: user.username }]
    }).sort({ updatedAt: -1 });

    if (!tareas.length) return bot.sendMessage(chatId, '❌ No hay tareas para mostrar.');
  
    const mensajes = tareas.map(t =>
      `📌 <b>${escapeHtml(t.title)}</b>\n📝 ${escapeHtml(t.description || 'Sin descripción')}\n🔥 <b>Importancia:</b> ${escapeHtml(t.importance)}`
    );
  
    return bot.sendMessage(chatId, `🗂️ <b>Todas tus tareas ordenadas por importancia:</b>\n\n${mensajes.join('\n\n')}`, {
      parse_mode: 'HTML'
    });
  }
  

  if (data === 'crear_vencimiento') {
    pendingExpirations.set(chatId, { step: 'title', reminders: { onExpiration: true, tenDaysBefore: true, customDaysBefore: null } });
    return sendCancelablePrompt(chatId, '📝 Escribí el *título* del vencimiento:', { parse_mode: 'Markdown' });
  }

  if (data === 'ver_vencimientos') {
    try {
      const user = await User.findOne({ telegramChatId: String(chatId) });
      if (!user) return bot.sendMessage(chatId, '❌ No estás registrado.');

      const expirations = await Expiration.find({ assignedTo: user.username }).sort({ expirationDate: 1 });
      if (!expirations.length) return bot.sendMessage(chatId, '📭 No tenés vencimientos asignados.');

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const getStatus = (exp) => {
        if (!exp.expirationDate) return 'sin-fecha';
        const target = new Date(`${exp.expirationDate}T${exp.expirationTime || '10:00'}`);
        const diffMs = target.getTime() - today.getTime();
        const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        if (target < today) return 'vencida';
        if (diffDays <= 10) return 'proxima';
        return 'activa';
      };

      const getReminderBadge = (exp) => {
        const r = exp.reminders || { onExpiration: true, tenDaysBefore: true, customDaysBefore: null };
        const parts = [];
        if (r.tenDaysBefore) parts.push('10d');
        if (r.customDaysBefore) parts.push(`${r.customDaysBefore}d`);
        if (!parts.length && r.onExpiration) parts.push('venc');
        return parts.length ? ` [${parts.join(' • ')}]` : '';
      };

      const mensaje = expirations.map(exp => {
        const status = getStatus(exp);
        const badge = getReminderBadge(exp);
        const statusIcon = status === 'vencida' ? '⚠️' : status === 'proxima' ? '🔥' : '✅';
        return `${statusIcon} <b>${escapeHtml(exp.title)}</b>${badge}\n📅 ${exp.expirationDate} ${exp.expirationTime || '10:00'}`;
      }).join('\n\n');

      return bot.sendMessage(chatId, `📋 <b>Tus vencimientos</b>\n\n${mensaje}`, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '⚠️ Vencidos', callback_data: 'exp_filter_vencidos' }],
            [{ text: '🔥 Próximos (10d)', callback_data: 'exp_filter_proximos' }],
            [{ text: '✅ Activos', callback_data: 'exp_filter_activos' }],
            [{ text: '📋 Todos', callback_data: 'exp_filter_todos' }]
          ]
        }
      });
    } catch (err) {
      console.error(err);
      bot.sendMessage(chatId, '❌ Error al obtener los vencimientos.');
    }
  }

  if (data.startsWith('exp_filter_')) {
    const filter = data.replace('exp_filter_', '');
    try {
      const user = await User.findOne({ telegramChatId: String(chatId) });
      if (!user) return bot.sendMessage(chatId, '❌ No estás registrado.');

      const expirations = await Expiration.find({ assignedTo: user.username }).sort({ expirationDate: 1 });
      if (!expirations.length) return bot.sendMessage(chatId, '📭 No tenés vencimientos asignados.');

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const getStatus = (exp) => {
        if (!exp.expirationDate) return 'sin-fecha';
        const target = new Date(`${exp.expirationDate}T${exp.expirationTime || '10:00'}`);
        const diffMs = target.getTime() - today.getTime();
        const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
        if (target < today) return 'vencida';
        if (diffDays <= 10) return 'proxima';
        return 'activa';
      };

      const getReminderBadge = (exp) => {
        const r = exp.reminders || { onExpiration: true, tenDaysBefore: true, customDaysBefore: null };
        const parts = [];
        if (r.tenDaysBefore) parts.push('10d');
        if (r.customDaysBefore) parts.push(`${r.customDaysBefore}d`);
        if (!parts.length && r.onExpiration) parts.push('venc');
        return parts.length ? ` [${parts.join(' • ')}]` : '';
      };

      let filtered = expirations;
      if (filter === 'vencidos') filtered = expirations.filter(e => getStatus(e) === 'vencida');
      else if (filter === 'proximos') filtered = expirations.filter(e => getStatus(e) === 'proxima');
      else if (filter === 'activos') filtered = expirations.filter(e => getStatus(e) === 'activa');

      if (!filtered.length) {
        return bot.sendMessage(chatId, `📭 No hay vencimientos en esta categoría.`, {
          reply_markup: {
            inline_keyboard: [[{ text: '🔙 Volver', callback_data: 'ver_vencimientos' }]]
          }
        });
      }

      const mensaje = filtered.map(exp => {
        const status = getStatus(exp);
        const badge = getReminderBadge(exp);
        const statusIcon = status === 'vencida' ? '⚠️' : status === 'proxima' ? '🔥' : '✅';
        return `${statusIcon} <b>${escapeHtml(exp.title)}</b>${badge}\n📅 ${exp.expirationDate} ${exp.expirationTime || '10:00'}`;
      }).join('\n\n');

      return bot.sendMessage(chatId, `📋 <b>Vencimientos - ${filter}</b>\n\n${mensaje}`, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '⚠️ Vencidos', callback_data: 'exp_filter_vencidos' }],
            [{ text: '🔥 Próximos (10d)', callback_data: 'exp_filter_proximos' }],
            [{ text: '✅ Activos', callback_data: 'exp_filter_activos' }],
            [{ text: '📋 Todos', callback_data: 'exp_filter_todos' }]
          ]
        }
      });
    } catch (err) {
      console.error(err);
      bot.sendMessage(chatId, '❌ Error al filtrar vencimientos.');
    }
  }

  if (data.startsWith('select_solution_') && session.awaitingSelection) {
    const index = parseInt(data.split('_').pop());
    const solutionId = session.searchResults?.[index];
    const solution = solutionId ? await Solution.findById(solutionId) : null;

    if (solution) {
      await bot.sendMessage(chatId, `<b>${escapeHtml(solution.title)}</b>\n\n${escapeHtml(solution.content)}\n\nReferencia: ${escapeHtml(solution.document_ref)}`, { parse_mode: 'HTML' });
    } else {
      await bot.sendMessage(chatId, '❌ No se pudo recuperar la solución.');
    }

    session.awaitingSelection = false;
    session.searchResults = null;
    userSessions.set(chatId, session);
    return;
  }

  if (data === 'crear_tarea') {
    pendingTaskDrafts.set(chatId, { step: 'title' });
    return sendCancelablePrompt(chatId, '📝 Escribí el *título* de la tarea:', { parse_mode: 'Markdown' });
  }

  if (data === 'confirm_task_create') {
    const draft = pendingTaskDrafts.get(chatId);
    if (!draft || draft.step !== 'confirm') {
      return bot.sendMessage(chatId, '❌ La creación de la tarea venció. Iniciá el proceso nuevamente.');
    }

    const task = new Task({
      title: draft.title,
      description: draft.description,
      notifyAssignedDate: draft.notifyAssignedDate,
      notifyAssignedTime: draft.notifyAssignedTime,
      assignedTo: draft.assignedTo,
      creator: user.username,
      status: 'No iniciada',
      importance: draft.importance,
      sendWhatsAppOwner: draft.sendWhatsAppOwner,
      sendWhatsAppAssignedTo: draft.sendWhatsAppAssignedTo
    });
    await task.save();
    pendingTaskDrafts.delete(chatId);
    return bot.sendMessage(chatId, `✅ Tarea creada: <b>${escapeHtml(task.title)}</b>`, { parse_mode: 'HTML' });
  }

  if (data.startsWith('exp_alerts_')) {
    const expId = data.replace('exp_alerts_', '');
    try {
      const user = await User.findOne({ telegramChatId: String(chatId) });
      if (!user) return bot.sendMessage(chatId, '❌ No estás registrado.');

      const exp = await Expiration.findById(expId);
      if (!exp || !exp.assignedTo.includes(user.username)) {
        return bot.sendMessage(chatId, '❌ No tenés permiso para modificar esta alerta.');
      }

      const telegramOn = user.notificationPreferences?.telegram !== false;
      const emailOn = user.notificationPreferences?.email;

      return bot.sendMessage(chatId,
        `🔔 <b>${escapeHtml(exp.title)}</b>\n📅 ${exp.expirationDate} ${exp.expirationTime || '10:00'}\n\nCanales de notificación:`,
        {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [{ text: `${telegramOn ? '✅' : '⬜'} Telegram`, callback_data: `exp_toggle_tg_${expId}` }],
              [{ text: `${emailOn ? '✅' : '⬜'} Email`, callback_data: `exp_toggle_email_${expId}` }],
              [{ text: '🔙 Volver', callback_data: '/mis_alertas' }]
            ]
          }
        }
      );
    } catch (error) {
      console.error('Error en exp_alerts:', error);
      return bot.sendMessage(chatId, '❌ Error al cargar alerta.');
    }
  }

  if (data.startsWith('exp_toggle_tg_')) {
    const expId = data.replace('exp_toggle_tg_', '');
    try {
      const user = await User.findOne({ telegramChatId: String(chatId) });
      if (!user) return bot.sendMessage(chatId, '❌ No estás registrado.');

      const newTelegram = user.notificationPreferences?.telegram === false;
      await User.findByIdAndUpdate(user._id, {
        $set: { 'notificationPreferences.telegram': newTelegram }
      });

      return bot.answerCallbackQuery(query.id, { text: `Telegram ${newTelegram ? 'activado' : 'desactivado'}` });
    } catch (error) {
      return bot.answerCallbackQuery(query.id, { text: 'Error al cambiar' });
    }
  }

  if (data.startsWith('exp_toggle_email_')) {
    const expId = data.replace('exp_toggle_email_', '');
    try {
      const user = await User.findOne({ telegramChatId: String(chatId) });
      if (!user) return bot.sendMessage(chatId, '❌ No estás registrado.');

      const newEmail = user.notificationPreferences?.email !== true;
      await User.findByIdAndUpdate(user._id, {
        $set: { 'notificationPreferences.email': newEmail }
      });

      return bot.answerCallbackQuery(query.id, { text: `Email ${newEmail ? 'activado' : 'desactivado'}` });
    } catch (error) {
      return bot.answerCallbackQuery(query.id, { text: 'Error al cambiar' });
    }
  }

  if (data === 'resumen_tareas') {
    const user = await User.findOne({ telegramChatId: String(chatId) });
    if (!user) return bot.sendMessage(chatId, '❌ No estás registrado.');
    return sendTaskSummary(chatId, user.username);
  }

  if (data.startsWith('tarea_estado_')) {
    const match = data.match(/^tarea_estado_([a-fA-F0-9]{24})_(.+)$/);
    if (!match) return bot.sendMessage(chatId, '❌ Acción no válida.');

    const [, taskId, rawStatus] = match;
    const decodedStatus = decodeURIComponent(rawStatus).replace(/_/g, ' ');
    const task = await Task.findOne({
      _id: taskId,
      $or: [{ assignedTo: user.username }, { creator: user.username }]
    });

    if (!task) return bot.sendMessage(chatId, '❌ No se pudo encontrar esa tarea.');
    if (!task.assignedTo.includes(user.username) && task.creator !== user.username) {
      return bot.sendMessage(chatId, '❌ No tenés permiso para modificar esta tarea.');
    }

    const validStatuses = ['No iniciada', 'En proceso', 'Finalizada'];
    if (!validStatuses.includes(decodedStatus)) {
      return bot.sendMessage(chatId, '❌ Estado no válido.');
    }

    task.status = decodedStatus;
    await task.save();

    return bot.sendMessage(chatId, `✅ Estado actualizado: ${task.title} → ${task.status}`);
  }

  if (data.startsWith('tarea_prioridad_')) {
    const match = data.match(/^tarea_prioridad_([a-fA-F0-9]{24})_(.+)$/);
    if (!match) return bot.sendMessage(chatId, '❌ Acción no válida.');

    const [, taskId, rawPriority] = match;
    const decodedPriority = decodeURIComponent(rawPriority).replace(/_/g, ' ');
    const task = await Task.findOne({
      _id: taskId,
      $or: [{ assignedTo: user.username }, { creator: user.username }]
    });

    if (!task) return bot.sendMessage(chatId, '❌ No se pudo encontrar esa tarea.');
    if (!task.assignedTo.includes(user.username) && task.creator !== user.username) {
      return bot.sendMessage(chatId, '❌ No tenés permiso para modificar esta tarea.');
    }

    const validPriorities = ['Urgente', 'Alta', 'Media', 'Baja'];
    if (!validPriorities.includes(decodedPriority)) {
      return bot.sendMessage(chatId, '❌ Prioridad no válida.');
    }

    task.importance = decodedPriority;
    await task.save();

    return bot.sendMessage(chatId, `✅ Prioridad actualizada: ${task.title} → ${task.importance}`);
  }
  
  if (data === 'verificar_rs232') {
    return bot.sendMessage(chatId, '📋 Seleccioná estación AIS:', {
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Todas las estaciones', callback_data: 'AIS_All' }],
          [{ text: 'AIS Buenos Aires', callback_data: 'AIS_Bs_As' }],
          [{ text: 'AIS Rosario', callback_data: 'AIS_Rosario' }],
          [{ text: 'AIS Montevideo', callback_data: 'AIS_Montevideo' }],
          [{ text: 'AIS Paraná', callback_data: 'AIS_Parana' }],
          [{ text: 'AIS Barranqueras', callback_data: 'AIS_Barranqueras' }],
          [{ text: 'AIS Bella Vista', callback_data: 'AIS_Bella_Vista' }],
          [{ text: 'AIS Carabelitas', callback_data: 'AIS_Carabelitas' }],
          [{ text: 'AIS Diamante', callback_data: 'AIS_Diamante' }],
          [{ text: 'AIS Empedrado', callback_data: 'AIS_Empedrado' }],
          [{ text: 'AIS La Paz', callback_data: 'AIS_La_Paz' }],
          [{ text: 'AIS La Plata', callback_data: 'AIS_La_Plata' }],
          [{ text: 'AIS Punta Indio', callback_data: 'AIS_Punta_Indio' }],
          [{ text: 'AIS Ramallo', callback_data: 'AIS_Ramallo' }],
          [{ text: 'AIS San Pedro', callback_data: 'AIS_San_Pedro' }],
          [{ text: 'AIS Veractiva', callback_data: 'AIS_Veractiva' }],
          [{ text: 'AIS Marine Traffic', callback_data: 'AIS_Marine_Traffic' }]
          
        ]
      }
    });
  }

  /* ESTACOINES AIS */
  const estaciones = ['AIS_Bs_As', 'AIS_Rosario', 'AIS_Montevideo', 'AIS_Parana','AIS_Barranqueras','AIS_Bella_Vista','AIS_Carabelitas','AIS_Diamante','AIS_Empedrado','AIS_La_Paz','AIS_La_Plata', 'AIS_Punta_Indio','AIS_Ramallo','AIS_San_Pedro','AIS_Veractiva','AIS_Marine_Traffic'];

  /* Previamente se deben agregar la conexion en index */ 
  function estacionesAIS(stationName) {
    if (data === stationName) {
      const { connected, receivingData } = getStatus(stationName);
      if (!connected) return bot.sendMessage(chatId, '❌ Conexión perdida con el servidor RS232');
      if (!receivingData) return bot.sendMessage(chatId, '⚠️ Conectado, pero no se están recibiendo datos');
      return bot.sendMessage(chatId, `✅ Estación ${stationName} funcionando correctamente`);
    }
  }
  function verificarEstacion(stationName) {
    const { connected, receivingData } = getStatus(stationName);
    if (!connected) {
      return bot.sendMessage(chatId, `❌ ${stationName}: Conexión perdida con el servidor RS232`);
    }
    if (!receivingData) {
      return bot.sendMessage(chatId, `⚠️ ${stationName}: Conectado, pero no se están recibiendo datos`);
    }
    return bot.sendMessage(chatId, `✅ ${stationName}: funcionando correctamente`);
  }
  
  if (data === 'AIS_All') {
    // Ejecutamos una función async anónima para usar await dentro
    (async () => {
      await bot.sendMessage(chatId, `🛳️⚓ Verificación de estaciones AIS ⚓🛳️`);
      for (const estacion of estaciones) {
        await verificarEstacion(estacion); // Espera que termine antes de pasar a la siguiente
      }
    })();
  } else if (estaciones.includes(data)) {
    verificarEstacion(data);
  }
  
/*   estacionesAIS('AIS_Bs_As');
  estacionesAIS('AIS_Rosario');
  estacionesAIS('AIS_Montevideo');
  estacionesAIS('AIS_Parana');
   */
  
    
  

  if (data === 'ver_tareas') {
    try {
      const user = await User.findOne({ telegramChatId: String(chatId) });
      if (!user) return bot.sendMessage(chatId, '❌ No estás registrado.');
  
      const tareas = await Task.find({
        $or: [
          { assignedTo: user.username },
          { creator: user.username }
        ]
      }).sort({
        importance: 1,
        createdAt: -1
      });
  
      if (!tareas.length) {
        return bot.sendMessage(chatId, '📭 No tenés tareas asignadas ni creadas.');
      }
  
      const importanciaOrden = { 'Urgente': 0, 'Alta': 1, 'Media': 2, 'Baja': 3 };
      tareas.sort((a, b) => importanciaOrden[a.importance] - importanciaOrden[b.importance]);
  
      const primerasTareas = tareas.slice(0, 10);
      const session = { tareas: tareas.map((task) => String(task._id)), mostrarDetalles: false };
      userSessions.set(chatId, session);
  
      const botones = primerasTareas.map((t, index) => [
        { text: `${t.title}`.slice(0, 64), callback_data: `ver_tarea_${index}` }
      ]);

      if (tareas.length > 10) {
        botones.push([{ text: '📂 Filtrar por importancia (mostrar todo)', callback_data: 'filtrar_tareas' }]);
      }
  
      return bot.sendMessage(chatId, '📝 Tus tareas estan ordenadadas por importancia y vencimiento (máx. 10), para ver la totalidad de las tareas ingresar en la plataforma de gestion DYB:', {
        reply_markup: { inline_keyboard: botones }
      });
  
    } catch (err) {
      console.error(err);
      return bot.sendMessage(chatId, '❌ Error al obtener tus tareas.');
    }
  }
  

  if (data === 'buscar_solución'){
    userSessions.set(chatId, { awaitingSearchQuery: true });
    return sendCancelablePrompt(chatId, '🔍 ¿Qué solución técnica estás buscando? Escribí un término de búsqueda.');
  }

  if (data === 'ver_perfil') {
    const user = await User.findOne({ telegramChatId: String(chatId) });
    if (!user) {
      return bot.sendMessage(chatId, '❌ Todavía no estás registrado en el bot.');
    }

    return bot.sendMessage(chatId,
      `👤 <b>Perfil</b>\n\nUsuario: ${escapeHtml(user.username)}\nRol: ${escapeHtml(user.role || 'user')}\nEmail: ${escapeHtml(user.email || 'No informado')}`,
      { parse_mode: 'HTML' }
    );
  }
  });
});

/* EXPORTACIÓN */
module.exports = bot;
