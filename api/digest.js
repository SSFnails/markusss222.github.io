// Утреннее сообщение мастеру: кто сегодня придёт. Запускается по расписанию.
// Тоже отвязано от приложения, при сбое ничего не ломает.
export default async function handler(req, res) {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) return res.status(200).json({ ok: false, reason: 'not configured' })

  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY
  const h = { apikey: key, Authorization: `Bearer ${key}` }

  // сегодня по московскому времени
  const today = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10)
  const bookings = await fetch(
    `${url}/rest/v1/bookings?date=eq.${today}&status=in.(new,confirmed)&select=time,price,clients(name,telegram,has_allergy),services(name)&order=time`,
    { headers: h },
  ).then((r) => r.json())

  let text
  if (!bookings || bookings.length === 0) {
    text = 'Доброе утро! Сегодня записей нет, можно выдохнуть.'
  } else {
    const rows = bookings.map((b) => {
      const time = (b.time || '').slice(0, 5)
      const allergy = b.clients?.has_allergy ? ' (аллергия!)' : ''
      const svc = b.services?.name ? ', ' + b.services.name : ''
      return `${time} — ${b.clients?.name || 'клиент'}${allergy}${svc}`
    })
    text = `Доброе утро! Сегодня к тебе:\n\n${rows.join('\n')}`
  }

  for (const id of chatId.split(',').map((s) => s.trim()).filter(Boolean)) {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: id, text }),
    })
  }
  res.status(200).json({ ok: true, count: bookings?.length || 0 })
}
