// Обработчик нажатий кнопок в Telegram: «Подтвердить» и «Отменить» прямо из бота.
// Telegram шлёт сюда callback при нажатии. Обновляем заявку в базе и правим сообщение.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).json({ ok: true })
  if (req.headers['x-telegram-bot-api-secret-token'] !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return res.status(401).json({ ok: false })
  }
  const token = process.env.TELEGRAM_BOT_TOKEN
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY
  const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }

  const tg = (method, payload) =>
    fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body
    const cq = body?.callback_query
    if (!cq) return res.status(200).json({ ok: true })

    const [action, bookingId] = (cq.data || '').split(':')
    const chatId = cq.message?.chat?.id
    const messageId = cq.message?.message_id
    const origText = cq.message?.text || ''

    // текущий статус, чтобы не переделывать уже обработанную заявку
    const cur = await fetch(`${url}/rest/v1/bookings?id=eq.${bookingId}&select=status,slot_id`, { headers: h }).then((r) => r.json())
    if (!cur?.[0]) {
      await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'Это тестовая кнопка, заявки уже нет.', show_alert: true })
      return res.status(200).json({ ok: true })
    }

    let note = ''
    let toast = ''
    if (action === 'confirm') {
      await fetch(`${url}/rest/v1/bookings?id=eq.${bookingId}`, { method: 'PATCH', headers: h, body: JSON.stringify({ status: 'confirmed' }) })
      // окошко из «ждёт подтверждения» становится окончательно занятым (зачёркнутым)
      if (cur[0].slot_id) {
        await fetch(`${url}/rest/v1/slots?id=eq.${cur[0].slot_id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ status: 'busy' }) })
      }
      note = '\n\n✅ ЗАПИСЬ ПОДТВЕРЖДЕНА'
      toast = 'Готово! Запись подтверждена ✅'
    } else if (action === 'cancel') {
      await fetch(`${url}/rest/v1/bookings?id=eq.${bookingId}`, { method: 'PATCH', headers: h, body: JSON.stringify({ status: 'cancelled' }) })
      if (cur[0].slot_id) {
        await fetch(`${url}/rest/v1/slots?id=eq.${cur[0].slot_id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ status: 'free', booking_id: null }) })
      }
      note = '\n\n❌ ЗАПИСЬ ОТМЕНЕНА, окошко снова свободно'
      toast = 'Отменено. Окошко снова свободно.'
    } else {
      await tg('answerCallbackQuery', { callback_query_id: cq.id })
      return res.status(200).json({ ok: true })
    }

    // всплывающее окно, чтобы Даша сразу видела результат на экране
    await tg('answerCallbackQuery', { callback_query_id: cq.id, text: toast, show_alert: true })
    if (chatId && messageId) {
      // убираем кнопки и дописываем итог, чтобы не нажали повторно
      await tg('editMessageText', { chat_id: chatId, message_id: messageId, text: origText + note, reply_markup: { inline_keyboard: [] } })
    }
    res.status(200).json({ ok: true })
  } catch (e) {
    res.status(200).json({ ok: false, error: String(e) })
  }
}
