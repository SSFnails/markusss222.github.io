// Бот-помощник мастера: меню, списки записей и кнопки управления прямо в Telegram.
// Работает без сайта (важно: Telegram доступен даже когда сайт режет оператор).
// Никак не мешает приложению: только читает и меняет статусы через тот же API.

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const STATUS_RU = { new: 'новая, ждёт подтверждения', confirmed: 'подтверждена', done: 'выполнена', cancelled: 'отменена', no_show: 'не пришла' }

const KEYBOARD = {
  keyboard: [[{ text: 'Сегодня' }, { text: 'Новые заявки' }], [{ text: 'Ближайшие записи' }]],
  resize_keyboard: true,
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).json({ ok: true })
  if (req.headers['x-telegram-bot-api-secret-token'] !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return res.status(401).json({ ok: false })
  }

  const token = process.env.TELEGRAM_BOT_TOKEN
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY
  const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  const allowed = (process.env.TELEGRAM_CHAT_ID || '').split(',').map((s) => s.trim()).filter(Boolean)

  const tg = (method, payload) =>
    fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => r.json())

  const db = (path, opts = {}) =>
    fetch(`${url}/rest/v1/${path}`, { headers: h, ...opts }).then((r) => r.json())

  const fmtDate = (iso) => {
    const d = new Date(iso + 'T12:00:00')
    return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`
  }

  // карточка записи текстом + кнопки под статус
  const card = (b) => {
    const c = b.clients || {}
    const tag = c.telegram && /^[a-zA-Z0-9_]+$/.test(c.telegram) ? '@' + c.telegram : c.telegram || ''
    const lines = [
      `${fmtDate(b.date)} в ${(b.time || '').slice(0, 5)}`,
      `${c.name || 'Клиент'}${tag ? ' ' + tag : ''}${c.phone ? ', ' + c.phone : ''}`,
      `Услуга: ${b.services?.name || 'решим на месте'}${b.with_design ? ', с дизайном' : ''}`,
    ]
    if (b.price) lines.push(`Цена: ${b.price} р.`)
    if (c.has_allergy) lines.push(`⚠ Аллергия${c.allergy_note ? ': ' + c.allergy_note : ''} (дома кот)`)
    if (b.notes) lines.push(`Комментарий: ${b.notes}`)
    lines.push(`Статус: ${STATUS_RU[b.status] || b.status}`)

    let row = []
    if (b.status === 'new') row = [{ text: 'Подтвердить ✅', callback_data: `confirm:${b.id}` }, { text: 'Отменить ❌', callback_data: `cancel:${b.id}` }]
    else if (b.status === 'confirmed') row = [{ text: 'Выполнена 💅', callback_data: `done:${b.id}` }, { text: 'Отменить ❌', callback_data: `cancel:${b.id}` }]
    return { text: lines.join('\n'), reply_markup: row.length ? { inline_keyboard: [row] } : undefined }
  }

  const sendList = async (chatId, bookings, emptyText) => {
    if (!bookings || bookings.length === 0) return tg('sendMessage', { chat_id: chatId, text: emptyText })
    for (const b of bookings.slice(0, 15)) {
      const c = card(b)
      await tg('sendMessage', { chat_id: chatId, text: c.text, reply_markup: c.reply_markup })
    }
  }

  const SELECT = 'select=*,clients(name,telegram,phone,has_allergy,allergy_note),services(name)'
  const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10)

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body

    // ===== нажатие кнопки =====
    const cq = body?.callback_query
    if (cq) {
      const from = String(cq.from?.id || '')
      if (allowed.length && !allowed.includes(from)) {
        await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'Нет доступа', show_alert: true })
        return res.status(200).json({ ok: true })
      }
      const [action, bookingId] = (cq.data || '').split(':')
      const chatId = cq.message?.chat?.id
      const messageId = cq.message?.message_id
      const origText = cq.message?.text || ''

      const cur = await db(`bookings?id=eq.${bookingId}&select=status,slot_id,price`)
      if (!cur?.[0]) {
        await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'Заявки уже нет (возможно, это старое сообщение).', show_alert: true })
        return res.status(200).json({ ok: true })
      }

      let note = ''
      let toast = ''
      if (action === 'confirm') {
        await db(`bookings?id=eq.${bookingId}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed' }) })
        if (cur[0].slot_id) await db(`slots?id=eq.${cur[0].slot_id}`, { method: 'PATCH', body: JSON.stringify({ status: 'busy' }) })
        note = '\n\n✅ ЗАПИСЬ ПОДТВЕРЖДЕНА'
        toast = 'Готово! Запись подтверждена ✅'
      } else if (action === 'cancel') {
        await db(`bookings?id=eq.${bookingId}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) })
        if (cur[0].slot_id) await db(`slots?id=eq.${cur[0].slot_id}`, { method: 'PATCH', body: JSON.stringify({ status: 'free', booking_id: null }) })
        note = '\n\n❌ ЗАПИСЬ ОТМЕНЕНА, окошко снова свободно'
        toast = 'Отменено. Окошко снова свободно.'
      } else if (action === 'done') {
        await db(`bookings?id=eq.${bookingId}`, { method: 'PATCH', body: JSON.stringify({ status: 'done' }) })
        note = cur[0].price
          ? `\n\n💅 ВЫПОЛНЕНА, ${cur[0].price} р. в доход`
          : '\n\n💅 ВЫПОЛНЕНА. Цена не указана, впиши её в приложении, чтобы попала в доход.'
        toast = cur[0].price ? `Отлично! ${cur[0].price} р. в доход 💅` : 'Отмечено. Цену впиши в приложении.'
      } else {
        await tg('answerCallbackQuery', { callback_query_id: cq.id })
        return res.status(200).json({ ok: true })
      }

      await tg('answerCallbackQuery', { callback_query_id: cq.id, text: toast, show_alert: true })
      if (chatId && messageId) {
        await tg('editMessageText', { chat_id: chatId, message_id: messageId, text: origText + note, reply_markup: { inline_keyboard: [] } })
      }
      return res.status(200).json({ ok: true })
    }

    // ===== команды и кнопки меню =====
    const msg = body?.message
    if (msg?.text) {
      const chatId = msg.chat.id
      const from = String(msg.from?.id || '')
      if (allowed.length && !allowed.includes(from)) {
        await tg('sendMessage', { chat_id: chatId, text: 'Этот бот только для мастера SSF nails.' })
        return res.status(200).json({ ok: true })
      }
      const t = msg.text.trim().toLowerCase()

      if (t === '/start' || t === '/menu' || t === 'меню') {
        await tg('sendMessage', {
          chat_id: chatId,
          text: 'Привет! Тут можно смотреть записи и подтверждать заявки, не заходя в приложение.\n\nВыбери кнопку внизу:',
          reply_markup: KEYBOARD,
        })
      } else if (t === 'сегодня' || t === '/today') {
        const d = today()
        const list = await db(`bookings?date=eq.${d}&status=in.(new,confirmed)&${SELECT}&order=time`)
        await tg('sendMessage', { chat_id: chatId, text: `Записи на ${fmtDate(d)}:`, reply_markup: KEYBOARD })
        await sendList(chatId, list, 'Сегодня записей нет, можно выдохнуть.')
      } else if (t === 'новые заявки' || t === '/new') {
        const list = await db(`bookings?status=eq.new&date=gte.${today()}&${SELECT}&order=date&order=time`)
        await tg('sendMessage', { chat_id: chatId, text: 'Заявки, которые ждут подтверждения:', reply_markup: KEYBOARD })
        await sendList(chatId, list, 'Новых заявок нет, всё разобрано.')
      } else if (t === 'ближайшие записи' || t === '/next') {
        const from2 = today()
        const to = new Date(Date.now() + 3 * 3600 * 1000 + 14 * 86400000).toISOString().slice(0, 10)
        const list = await db(`bookings?date=gte.${from2}&date=lte.${to}&status=in.(new,confirmed)&${SELECT}&order=date&order=time`)
        await tg('sendMessage', { chat_id: chatId, text: 'Записи на две недели вперёд:', reply_markup: KEYBOARD })
        await sendList(chatId, list, 'На ближайшие две недели записей нет.')
      } else {
        await tg('sendMessage', { chat_id: chatId, text: 'Выбери кнопку внизу: Сегодня, Новые заявки или Ближайшие записи.', reply_markup: KEYBOARD })
      }
      return res.status(200).json({ ok: true })
    }

    res.status(200).json({ ok: true })
  } catch (e) {
    res.status(200).json({ ok: false, error: String(e) })
  }
}
